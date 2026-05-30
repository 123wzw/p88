import React, { useState, useEffect } from 'react';
import { useWorkbenchStore } from '../../store';
import { getTaskStatus, cancelTask } from '../../utils/tauri';
import type { TaskStatus } from '../../types';

const TaskQueue: React.FC = () => {
  const { tasks, updateTask } = useWorkbenchStore();
  const [filter, setFilter] = useState<'all' | 'pending' | 'running' | 'completed' | 'failed'>('all');

  useEffect(() => {
    const interval = setInterval(async () => {
      for (const task of tasks) {
        if (task.status.type === 'Running') {
          try {
            const status = await getTaskStatus(task.id);
            if (status) {
              updateTask(task.id, { status });
            }
          } catch (e) {
            console.error('Failed to get task status:', e);
          }
        }
      }
    }, 2000);

    return () => clearInterval(interval);
  }, [tasks, updateTask]);

  const filteredTasks = tasks.filter((task) => {
    if (filter === 'all') return true;
    return task.status.type.toLowerCase() === filter;
  });

  const getStatusColor = (status: TaskStatus) => {
    switch (status.type) {
      case 'Pending':
        return 'bg-yellow-100 text-yellow-800 border-yellow-300';
      case 'Running':
        return 'bg-blue-100 text-blue-800 border-blue-300';
      case 'Completed':
        return 'bg-green-100 text-green-800 border-green-300';
      case 'Failed':
        return 'bg-red-100 text-red-800 border-red-300';
      case 'Cancelled':
        return 'bg-gray-100 text-gray-800 border-gray-300';
      default:
        return 'bg-gray-100 text-gray-800 border-gray-300';
    }
  };

  const getStatusIcon = (status: TaskStatus) => {
    switch (status.type) {
      case 'Pending':
        return '⏳';
      case 'Running':
        return '🔄';
      case 'Completed':
        return '✅';
      case 'Failed':
        return '❌';
      case 'Cancelled':
        return '⛔';
      default:
        return '❓';
    }
  };

  const getTaskTypeIcon = (type: string) => {
    switch (type) {
      case 'Alignment':
        return '🔗';
      case 'Phylogeny':
        return '🌳';
      case 'BamParsing':
        return '📄';
      case 'CoverageAnalysis':
        return '📊';
      case 'VariantCalling':
        return '🧬';
      case 'Custom':
        return '⚙️';
      default:
        return '📋';
    }
  };

  const handleCancelTask = async (taskId: string) => {
    try {
      await cancelTask(taskId);
      updateTask(taskId, { status: { type: 'Cancelled' } });
    } catch (e) {
      console.error('Failed to cancel task:', e);
    }
  };

  const formatDate = (dateStr: string | null) => {
    if (!dateStr) return 'N/A';
    return new Date(dateStr).toLocaleString();
  };

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-xl font-bold">任务队列</h2>
        <div className="flex items-center gap-2">
          <span className="text-sm text-gray-500">共 {tasks.length} 个任务</span>
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value as any)}
            className="px-3 py-1 text-sm border rounded bg-white"
          >
            <option value="all">全部</option>
            <option value="pending">等待中</option>
            <option value="running">运行中</option>
            <option value="completed">已完成</option>
            <option value="failed">失败</option>
          </select>
        </div>
      </div>

      {filteredTasks.length === 0 ? (
        <div className="flex-1 flex items-center justify-center text-gray-500">
          <div className="text-center">
            <p className="text-4xl mb-2">📭</p>
            <p className="text-lg">暂无任务</p>
            <p className="text-sm">开始分析后，任务将显示在这里</p>
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto space-y-3">
          {filteredTasks.map((task) => (
            <div
              key={task.id}
              className="p-4 bg-white border rounded-lg shadow-sm hover:shadow-md transition-shadow"
            >
              <div className="flex items-start justify-between">
                <div className="flex items-start gap-3 flex-1">
                  <span className="text-2xl">{getTaskTypeIcon(task.task_type)}</span>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="font-semibold truncate">{task.name}</h3>
                      <span
                        className={`px-2 py-0.5 text-xs border rounded-full ${getStatusColor(
                          task.status
                        )}`}
                      >
                        {getStatusIcon(task.status)} {task.status.type}
                      </span>
                      <span className="text-xs text-gray-400">优先级: {task.priority}</span>
                    </div>
                    <p className="text-sm text-gray-600 mt-1">{task.description}</p>

                    {task.status.type === 'Running' && (
                      <div className="mt-2">
                        <div className="flex items-center justify-between text-xs text-gray-500 mb-1">
                          <span>{task.status.message}</span>
                          <span>{task.status.progress.toFixed(1)}%</span>
                        </div>
                        <div className="w-full h-2 bg-gray-200 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-blue-500 rounded-full transition-all duration-300"
                            style={{ width: `${task.status.progress}%` }}
                          />
                        </div>
                      </div>
                    )}

                    {task.status.type === 'Failed' && (
                      <div className="mt-2 p-2 bg-red-50 rounded text-sm text-red-700">
                        错误: {task.status.error}
                      </div>
                    )}

                    <div className="flex items-center gap-4 mt-2 text-xs text-gray-400">
                      <span>创建: {formatDate(task.created_at)}</span>
                      {task.started_at && (
                        <span>开始: {formatDate(task.started_at)}</span>
                      )}
                      {task.completed_at && (
                        <span>完成: {formatDate(task.completed_at)}</span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 ml-4">
                  {task.status.type === 'Running' || task.status.type === 'Pending' ? (
                    <button
                      onClick={() => handleCancelTask(task.id)}
                      className="px-3 py-1 text-sm text-red-600 border border-red-300 rounded hover:bg-red-50 transition-colors"
                    >
                      取消
                    </button>
                  ) : task.status.type === 'Completed' ? (
                    <button
                      onClick={() => {
                        const result = (task.status as any).result;
                        if (result) {
                          console.log('Task result:', result);
                        }
                      }}
                      className="px-3 py-1 text-sm text-blue-600 border border-blue-300 rounded hover:bg-blue-50 transition-colors"
                    >
                      查看结果
                    </button>
                  ) : null}
                </div>
              </div>

              {task.depends_on.length > 0 && (
                <div className="mt-3 pt-3 border-t text-xs text-gray-500">
                  依赖任务: {task.depends_on.join(', ')}
                </div>
              )}

              {task.checkpoint && (
                <div className="mt-2 text-xs text-gray-400">
                  💾 已保存断点，支持续算
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="mt-4 p-4 bg-gray-50 rounded-lg">
        <h4 className="font-medium text-sm mb-2">任务统计</h4>
        <div className="grid grid-cols-4 gap-4 text-center">
          <div>
            <p className="text-2xl font-bold text-yellow-600">
              {tasks.filter((t) => t.status.type === 'Pending').length}
            </p>
            <p className="text-xs text-gray-500">等待中</p>
          </div>
          <div>
            <p className="text-2xl font-bold text-blue-600">
              {tasks.filter((t) => t.status.type === 'Running').length}
            </p>
            <p className="text-xs text-gray-500">运行中</p>
          </div>
          <div>
            <p className="text-2xl font-bold text-green-600">
              {tasks.filter((t) => t.status.type === 'Completed').length}
            </p>
            <p className="text-xs text-gray-500">已完成</p>
          </div>
          <div>
            <p className="text-2xl font-bold text-red-600">
              {tasks.filter((t) => t.status.type === 'Failed' || t.status.type === 'Cancelled').length}
            </p>
            <p className="text-xs text-gray-500">已结束</p>
          </div>
        </div>
      </div>
    </div>
  );
};

export default TaskQueue;
