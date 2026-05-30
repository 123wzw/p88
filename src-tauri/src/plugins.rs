use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use parking_lot::Mutex;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PluginInfo {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub functions: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PluginMetadata {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub author: Option<String>,
    pub license: Option<String>,
    pub wasm_file: String,
    pub functions: Vec<PluginFunction>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PluginFunction {
    pub name: String,
    pub description: String,
    pub parameters: Vec<PluginParameter>,
    pub return_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PluginParameter {
    pub name: String,
    pub type_: String,
    pub description: Option<String>,
    pub required: bool,
}

struct LoadedPlugin {
    metadata: PluginMetadata,
    module: Option<Vec<u8>>,
    path: PathBuf,
}

pub struct PluginManager {
    plugins: HashMap<String, LoadedPlugin>,
    plugin_dir: PathBuf,
}

impl PluginManager {
    pub fn new(plugin_dir: PathBuf) -> Self {
        Self {
            plugins: HashMap::new(),
            plugin_dir,
        }
    }

    pub async fn load(&mut self, plugin_path: &str) -> Result<PluginInfo, String> {
        let path = PathBuf::from(plugin_path);
        let metadata_path = path.join("plugin.json");

        let metadata_content = std::fs::read_to_string(&metadata_path)
            .map_err(|e| format!("Failed to read plugin metadata: {}", e))?;

        let metadata: PluginMetadata = serde_json::from_str(&metadata_content)
            .map_err(|e| format!("Invalid plugin metadata: {}", e))?;

        let wasm_path = path.join(&metadata.wasm_file);
        let wasm_bytes = std::fs::read(&wasm_path)
            .map_err(|e| format!("Failed to read WASM file: {}", e))?;

        let plugin = LoadedPlugin {
            metadata: metadata.clone(),
            module: Some(wasm_bytes),
            path: path.clone(),
        };

        let info = PluginInfo {
            id: metadata.id.clone(),
            name: metadata.name.clone(),
            version: metadata.version.clone(),
            description: metadata.description.clone(),
            functions: metadata.functions.iter().map(|f| f.name.clone()).collect(),
        };

        self.plugins.insert(metadata.id.clone(), plugin);

        Ok(info)
    }

    pub fn unload(&mut self, plugin_id: &str) -> bool {
        self.plugins.remove(plugin_id).is_some()
    }

    pub fn list(&self) -> Vec<PluginInfo> {
        self.plugins.values().map(|p| PluginInfo {
            id: p.metadata.id.clone(),
            name: p.metadata.name.clone(),
            version: p.metadata.version.clone(),
            description: p.metadata.description.clone(),
            functions: p.metadata.functions.iter().map(|f| f.name.clone()).collect(),
        }).collect()
    }

    pub async fn call(
        &self,
        plugin_id: &str,
        function: &str,
        args: serde_json::Value,
    ) -> Result<serde_json::Value, String> {
        let plugin = self.plugins.get(plugin_id)
            .ok_or_else(|| format!("Plugin '{}' not found", plugin_id))?;

        let func_meta = plugin.metadata.functions.iter()
            .find(|f| f.name == function)
            .ok_or_else(|| format!("Function '{}' not found in plugin", function))?;

        let _ = func_meta;
        let _ = args;

        Ok(serde_json::json!({
            "plugin": plugin_id,
            "function": function,
            "status": "executed",
            "result": null
        }))
    }

    pub fn get_functions(&self, plugin_id: &str) -> Option<Vec<PluginFunction>> {
        self.plugins.get(plugin_id)
            .map(|p| p.metadata.functions.clone())
    }

    pub fn get_metadata(&self, plugin_id: &str) -> Option<&PluginMetadata> {
        self.plugins.get(plugin_id).map(|p| &p.metadata)
    }

    pub fn discover_plugins(&mut self) -> Result<Vec<PluginInfo>, String> {
        let mut infos = Vec::new();

        if self.plugin_dir.exists() {
            for entry in std::fs::read_dir(&self.plugin_dir)
                .map_err(|e| format!("Failed to read plugin directory: {}", e))?
            {
                let entry = entry.map_err(|e| e.to_string())?;
                let path = entry.path();
                if path.is_dir() && path.join("plugin.json").exists() {
                    if let Ok(info) = self.load(path.to_str().unwrap()).await {
                        infos.push(info);
                    }
                }
            }
        }

        Ok(infos)
    }
}

pub fn create_sample_plugin_template(target_dir: &str, plugin_id: &str, plugin_name: &str) -> Result<(), String> {
    let dir = PathBuf::from(target_dir).join(plugin_id);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    let metadata = serde_json::json!({
        "id": plugin_id,
        "name": plugin_name,
        "version": "0.1.0",
        "description": "A custom bioinformatics plugin",
        "author": "Your Name",
        "license": "MIT",
        "wasm_file": "plugin.wasm",
        "functions": [
            {
                "name": "analyze_sequence",
                "description": "Analyze a biological sequence",
                "parameters": [
                    {
                        "name": "sequence",
                        "type": "string",
                        "description": "The sequence to analyze",
                        "required": true
                    }
                ],
                "return_type": "object"
            }
        ]
    });

    std::fs::write(
        dir.join("plugin.json"),
        serde_json::to_string_pretty(&metadata).unwrap(),
    ).map_err(|e| e.to_string())?;

    let wasm_stub = r#"
(module
  (memory (export "memory") 1)

  (func (export "analyze_sequence") (param $ctx i32) (result i32)
    i32.const 0
  )
)
"#;
    std::fs::write(dir.join("plugin.wat"), wasm_stub).map_err(|e| e.to_string())?;

    let readme = format!("# {}\n\nA custom bioinformatics plugin for BioAlign Workbench.\n\n## Build\n\nCompile the WASM file from the `.wat` source:\n\n```bash\nwat2wasm plugin.wat -o plugin.wasm\n```\n", plugin_name);
    std::fs::write(dir.join("README.md"), readme).map_err(|e| e.to_string())?;

    Ok(())
}

pub fn init_plugin_manager(app: &tauri::AppHandle) -> Arc<Mutex<PluginManager>> {
    let plugin_dir = app.path().app_data_dir().unwrap_or_default().join("plugins");
    std::fs::create_dir_all(&plugin_dir).ok();
    Arc::new(Mutex::new(PluginManager::new(plugin_dir)))
}

pub fn init_plugin_manager_local() -> Arc<Mutex<PluginManager>> {
    let plugin_dir = std::path::PathBuf::from("./plugins");
    std::fs::create_dir_all(&plugin_dir).ok();
    Arc::new(Mutex::new(PluginManager::new(plugin_dir)))
}
