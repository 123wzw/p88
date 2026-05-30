use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::sync::Arc;
use parking_lot::Mutex;
use tauri::AppHandle;
use uuid::Uuid;
use chrono::{DateTime, Utc};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum TaskType {
    Alignment,
    Phylogeny,
    BamParsing,
    CoverageAnalysis,
    VariantCalling,
    Custom { plugin_id: String, function: String },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum TaskStatus {
    Pending,
    Running { progress: f32, message: String },
    Completed { result: serde_json::Value },
    Failed { error: String },
    Cancelled,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Task {
    pub id: String,
    pub task_type: TaskType,
    pub name: String,
    pub description: String,
    pub parameters: serde_json::Value,
    pub status: TaskStatus,
    pub priority: u8,
    pub created_at: DateTime<Utc>,
    pub started_at: Option<DateTime<Utc>>,
    pub completed_at: Option<DateTime<Utc>>,
    pub checkpoint: Option<serde_json::Value>,
    pub depends_on: Vec<String>,
}

pub struct TaskQueue {
    pending: VecDeque<Task>,
    running: HashMap<String, Task>,
    completed: HashMap<String, Task>,
    failed: HashMap<String, Task>,
    cancelled: HashMap<String, Task>,
    max_concurrent: usize,
    app_handle: Option<AppHandle>,
}

impl TaskQueue {
    pub fn new(max_concurrent: usize) -> Self {
        Self {
            pending: VecDeque::new(),
            running: HashMap::new(),
            completed: HashMap::new(),
            failed: HashMap::new(),
            cancelled: HashMap::new(),
            max_concurrent,
            app_handle: None,
        }
    }

    pub fn set_app_handle(&mut self, app: AppHandle) {
        self.app_handle = Some(app);
    }

    pub fn submit(&mut self, mut task: Task) -> String {
        task.id = Uuid::new_v4().to_string();
        task.status = TaskStatus::Pending;
        task.created_at = Utc::now();
        let id = task.id.clone();

        let insert_pos = self.pending.partition_point(|t| t.priority > task.priority);
        self.pending.insert(insert_pos, task);

        self.emit_task_updated(&id);
        id
    }

    pub fn get_status(&self, task_id: &str) -> Option<TaskStatus> {
        if let Some(task) = self.running.get(task_id) {
            return Some(task.status.clone());
        }
        if let Some(task) = self.completed.get(task_id) {
            return Some(task.status.clone());
        }
        if let Some(task) = self.failed.get(task_id) {
            return Some(task.status.clone());
        }
        if let Some(task) = self.cancelled.get(task_id) {
            return Some(task.status.clone());
        }
        self.pending.iter().find(|t| t.id == task_id).map(|t| t.status.clone())
    }

    pub fn cancel(&mut self, task_id: &str) -> bool {
        if let Some(task) = self.pending.iter_mut().find(|t| t.id == task_id) {
            task.status = TaskStatus::Cancelled;
            if let Some(t) = self.pending.iter().position(|t| t.id == task_id) {
                let task = self.pending.remove(t).unwrap();
                self.cancelled.insert(task_id.to_string(), task);
            }
            return true;
        }
        false
    }

    pub fn get_next(&mut self) -> Option<Task> {
        if self.running.len() >= self.max_concurrent {
            return None;
        }
        self.pending.pop_front()
    }

    pub fn start_task(&mut self, mut task: Task) {
        task.status = TaskStatus::Running { progress: 0.0, message: "Starting...".to_string() };
        task.started_at = Some(Utc::now());
        self.running.insert(task.id.clone(), task);
    }

    pub fn update_progress(&mut self, task_id: &str, progress: f32, message: String) {
        if let Some(task) = self.running.get_mut(task_id) {
            task.status = TaskStatus::Running { progress, message };
            self.emit_task_updated(task_id);
        }
    }

    pub fn complete_task(&mut self, task_id: &str, result: serde_json::Value) {
        if let Some(mut task) = self.running.remove(task_id) {
            task.status = TaskStatus::Completed { result };
            task.completed_at = Some(Utc::now());
            self.completed.insert(task_id.to_string(), task);
            self.emit_task_updated(task_id);
        }
    }

    pub fn fail_task(&mut self, task_id: &str, error: String) {
        if let Some(mut task) = self.running.remove(task_id) {
            task.status = TaskStatus::Failed { error };
            task.completed_at = Some(Utc::now());
            self.failed.insert(task_id.to_string(), task);
            self.emit_task_updated(task_id);
        }
    }

    pub fn save_checkpoint(&mut self, task_id: &str, checkpoint: serde_json::Value) {
        if let Some(task) = self.running.get_mut(task_id) {
            task.checkpoint = Some(checkpoint);
        }
    }

    pub fn get_checkpoint(&self, task_id: &str) -> Option<serde_json::Value> {
        self.running.get(task_id).and_then(|t| t.checkpoint.clone())
    }

    pub fn get_all_tasks(&self) -> Vec<Task> {
        let mut all = Vec::new();
        all.extend(self.pending.iter().cloned());
        all.extend(self.running.values().cloned());
        all.extend(self.completed.values().cloned());
        all.extend(self.failed.values().cloned());
        all.extend(self.cancelled.values().cloned());
        all.sort_by(|a, b| b.created_at.cmp(&a.created_at));
        all
    }

    fn emit_task_updated(&self, task_id: &str) {
        if let Some(app) = &self.app_handle {
            let _ = app.emit("task-updated", task_id);
        }
    }
}

pub fn init_task_queue(app: AppHandle) {
    let queue = Arc::new(Mutex::new(TaskQueue::new(num_cpus::get())));
    app.manage(queue.clone());

    let queue_clone = queue.clone();
    let app_clone = app.clone();

    std::thread::spawn(move || {
        loop {
            let next_task = {
                let mut q = queue_clone.lock();
                q.set_app_handle(app_clone.clone());
                q.get_next()
            };

            if let Some(task) = next_task {
                execute_task(task, queue_clone.clone());
            }

            std::thread::sleep(std::time::Duration::from_millis(100));
        }
    });
}

fn execute_task(task: Task, queue: Arc<Mutex<TaskQueue>>) {
    let task_id = task.id.clone();

    {
        let mut q = queue.lock();
        q.start_task(task);
    }

    std::thread::spawn(move || {
        let result = match &task.task_type {
            TaskType::Alignment => {
                execute_alignment_task(&task, &queue, &task_id)
            }
            TaskType::Phylogeny => {
                execute_phylogeny_task(&task, &queue, &task_id)
            }
            TaskType::BamParsing => {
                execute_bam_parsing_task(&task, &queue, &task_id)
            }
            TaskType::CoverageAnalysis => {
                execute_coverage_task(&task, &queue, &task_id)
            }
            TaskType::VariantCalling => {
                execute_variant_task(&task, &queue, &task_id)
            }
            TaskType::Custom { plugin_id, function } => {
                execute_custom_task(&task, plugin_id, function, &queue, &task_id)
            }
        };

        let mut q = queue.lock();
        match result {
            Ok(value) => q.complete_task(&task_id, value),
            Err(e) => q.fail_task(&task_id, e),
        }
    });
}

fn execute_alignment_task(
    _task: &Task,
    _queue: &Arc<Mutex<TaskQueue>>,
    _task_id: &str,
) -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({ "status": "alignment completed" }))
}

fn execute_phylogeny_task(
    _task: &Task,
    _queue: &Arc<Mutex<TaskQueue>>,
    _task_id: &str,
) -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({ "status": "phylogeny completed" }))
}

fn execute_bam_parsing_task(
    _task: &Task,
    _queue: &Arc<Mutex<TaskQueue>>,
    _task_id: &str,
) -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({ "status": "bam parsing completed" }))
}

fn execute_coverage_task(
    _task: &Task,
    _queue: &Arc<Mutex<TaskQueue>>,
    _task_id: &str,
) -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({ "status": "coverage analysis completed" }))
}

fn execute_variant_task(
    _task: &Task,
    _queue: &Arc<Mutex<TaskQueue>>,
    _task_id: &str,
) -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({ "status": "variant calling completed" }))
}

fn execute_custom_task(
    task: &Task,
    _plugin_id: &str,
    _function: &str,
    _queue: &Arc<Mutex<TaskQueue>>,
    _task_id: &str,
) -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({ "status": "custom task completed", "params": task.parameters }))
}
