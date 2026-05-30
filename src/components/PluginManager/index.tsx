import React, { useState, useEffect } from 'react';
import { useWorkbenchStore } from '../../store';
import { listPlugins, loadPlugin, unloadPlugin, callPluginFunction } from '../../utils/tauri';
import type { PluginInfo } from '../../types';

const PluginManager: React.FC = () => {
  const { plugins, setPlugins, setLoading, setError } = useWorkbenchStore();
  const [selectedPlugin, setSelectedPlugin] = useState<PluginInfo | null>(null);
  const [selectedFunction, setSelectedFunction] = useState<string>('');
  const [functionArgs, setFunctionArgs] = useState<string>('{}');
  const [functionResult, setFunctionResult] = useState<string>('');
  const [isCalling, setIsCalling] = useState(false);

  useEffect(() => {
    loadPlugins();
  }, []);

  const loadPlugins = async () => {
    setLoading('plugins', true);
    try {
      const pluginList = await listPlugins();
      setPlugins(pluginList);
    } catch (e) {
      setError('加载插件列表失败');
      console.error('Failed to load plugins:', e);
    } finally {
      setLoading('plugins', false);
    }
  };

  const handleLoadPlugin = async () => {
    try {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.wasm,.json';

      input.onchange = async (e: Event) => {
        const target = e.target as HTMLInputElement;
        const file = target.files?.[0];
        if (!file) return;

        setLoading('loadPlugin', true);
        try {
          const filePath = (file as any).path || (file as any).webkitRelativePath || file.name;
          const plugin = await loadPlugin(filePath);
          setPlugins([...plugins, plugin]);
        } catch (e) {
          setError('插件加载失败');
          console.error('Failed to load plugin:', e);
        } finally {
          setLoading('loadPlugin', false);
        }
      };

      input.click();
    } catch (e) {
      console.error('Plugin load error:', e);
    }
  };

  const handleUnloadPlugin = async (pluginId: string) => {
    try {
      await unloadPlugin(pluginId);
      setPlugins(plugins.filter((p) => p.id !== pluginId));
      if (selectedPlugin?.id === pluginId) {
        setSelectedPlugin(null);
      }
    } catch (e) {
      setError('卸载插件失败');
      console.error('Failed to unload plugin:', e);
    }
  };

  const handleCallFunction = async () => {
    if (!selectedPlugin || !selectedFunction) return;

    setIsCalling(true);
    setFunctionResult('');
    try {
      let args = {};
      try {
        args = JSON.parse(functionArgs);
      } catch (e) {
        setFunctionResult('错误: JSON 参数格式不正确');
        return;
      }

      const result = await callPluginFunction(selectedPlugin.id, selectedFunction, args);
      setFunctionResult(JSON.stringify(result, null, 2));
    } catch (e) {
      setFunctionResult(`错误: ${e}`);
      console.error('Failed to call function:', e);
    } finally {
      setIsCalling(false);
    }
  };

  const loadSamplePlugins = () => {
    const samplePlugins: PluginInfo[] = [
      {
        id: 'plugin-variant-caller',
        name: 'Variant Caller',
        version: '1.0.0',
        description: '基于贝叶斯模型的变异检测插件，支持 SNP 和 InDel 检测',
        functions: ['call_variants', 'filter_variants', 'annotate_variants'],
      },
      {
        id: 'plugin-phylogenetics',
        name: 'Advanced Phylogenetics',
        version: '2.1.0',
        description: '高级系统发育分析插件，支持最大似然法和贝叶斯推断',
        functions: ['ml_tree', 'bayesian_tree', 'ancestral_state', 'molecular_clock'],
      },
      {
        id: 'plugin-assembly',
        name: 'Genome Assembler',
        version: '0.5.0',
        description: '基因组序列拼接插件，基于 de Bruijn 图算法',
        functions: ['assemble_genome', 'scaffold', 'gap_fill', 'assess_quality'],
      },
      {
        id: 'plugin-annotation',
        name: 'Gene Annotator',
        version: '1.2.0',
        description: '基因结构预测和功能注释插件',
        functions: ['predict_genes', 'find_orf', 'annotate_domain', 'go_enrichment'],
      },
    ];
    setPlugins(samplePlugins);
  };

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-xl font-bold">插件管理</h2>
        <div className="flex items-center gap-2">
          <button
            onClick={loadSamplePlugins}
            className="px-3 py-1.5 text-sm bg-gray-100 border rounded hover:bg-gray-200"
          >
            加载示例插件
          </button>
          <button
            onClick={handleLoadPlugin}
            className="px-4 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700"
          >
            加载插件
          </button>
          <button
            onClick={loadPlugins}
            className="px-3 py-1.5 text-sm border rounded hover:bg-gray-50"
          >
            刷新
          </button>
        </div>
      </div>

      <div className="flex flex-1 gap-4 overflow-hidden">
        <div className="w-72 flex flex-col overflow-hidden">
          <div className="text-sm text-gray-500 mb-2">
            已加载 {plugins.length} 个插件
          </div>
          <div className="flex-1 overflow-y-auto space-y-2">
            {plugins.length === 0 ? (
              <div className="p-8 text-center text-gray-400">
                <p className="text-3xl mb-2">🔌</p>
                <p>暂无插件</p>
                <p className="text-sm">点击"加载插件"或"加载示例插件"开始</p>
              </div>
            ) : (
              plugins.map((plugin) => (
                <div
                  key={plugin.id}
                  onClick={() => {
                    setSelectedPlugin(plugin);
                    setSelectedFunction('');
                    setFunctionResult('');
                  }}
                  className={`p-3 border rounded-lg cursor-pointer transition-all ${
                    selectedPlugin?.id === plugin.id
                      ? 'border-blue-500 bg-blue-50'
                      : 'hover:border-gray-300 hover:bg-gray-50'
                  }`}
                >
                  <div className="flex items-start justify-between">
                    <div>
                      <h3 className="font-semibold">{plugin.name}</h3>
                      <p className="text-xs text-gray-500">v{plugin.version}</p>
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleUnloadPlugin(plugin.id);
                      }}
                      className="text-gray-400 hover:text-red-500 text-sm"
                    >
                      卸载
                    </button>
                  </div>
                  <p className="text-xs text-gray-600 mt-2 line-clamp-2">
                    {plugin.description}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {plugin.functions.slice(0, 3).map((fn) => (
                      <span
                        key={fn}
                        className="px-1.5 py-0.5 text-xs bg-gray-100 rounded"
                      >
                        {fn}
                      </span>
                    ))}
                    {plugin.functions.length > 3 && (
                      <span className="px-1.5 py-0.5 text-xs bg-gray-100 rounded">
                        +{plugin.functions.length - 3}
                      </span>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="flex-1 border rounded-lg overflow-hidden flex flex-col">
          {selectedPlugin ? (
            <>
              <div className="p-4 border-b bg-gray-50">
                <h3 className="font-bold text-lg">{selectedPlugin.name}</h3>
                <p className="text-sm text-gray-600 mt-1">
                  {selectedPlugin.description}
                </p>
                <div className="flex items-center gap-4 mt-2 text-xs text-gray-500">
                  <span>ID: {selectedPlugin.id}</span>
                  <span>版本: {selectedPlugin.version}</span>
                  <span>函数: {selectedPlugin.functions.length} 个</span>
                </div>
              </div>

              <div className="p-4 flex-1 overflow-y-auto">
                <h4 className="font-medium mb-3">插件函数</h4>
                <div className="grid grid-cols-2 gap-2 mb-4">
                  {selectedPlugin.functions.map((fn) => (
                    <button
                      key={fn}
                      onClick={() => setSelectedFunction(fn)}
                      className={`p-2 text-sm text-left border rounded transition-colors ${
                        selectedFunction === fn
                          ? 'bg-blue-50 border-blue-300'
                          : 'hover:bg-gray-50'
                      }`}
                    >
                      <span className="text-blue-600">ƒ</span> {fn}
                    </button>
                  ))}
                </div>

                {selectedFunction && (
                  <div className="space-y-4">
                    <div>
                      <label className="block text-sm font-medium mb-1">
                        函数参数 (JSON 格式)
                      </label>
                      <textarea
                        value={functionArgs}
                        onChange={(e) => setFunctionArgs(e.target.value)}
                        className="w-full h-32 p-2 border rounded font-mono text-sm"
                        placeholder='{"param1": "value1", "param2": 123}'
                      />
                    </div>

                    <button
                      onClick={handleCallFunction}
                      disabled={isCalling}
                      className="px-4 py-2 bg-green-600 text-white rounded hover:bg-green-700 disabled:opacity-50"
                    >
                      {isCalling ? '执行中...' : `执行 ${selectedFunction}`}
                    </button>

                    {functionResult && (
                      <div>
                        <label className="block text-sm font-medium mb-1">执行结果</label>
                        <pre className="w-full h-48 p-3 bg-gray-900 text-green-400 rounded overflow-auto text-xs font-mono">
                          {functionResult}
                        </pre>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center text-gray-400">
              <div className="text-center">
                <p className="text-4xl mb-2">👈</p>
                <p>选择一个插件查看详情</p>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="mt-4 p-4 bg-blue-50 border border-blue-200 rounded-lg">
        <h4 className="font-medium text-sm text-blue-800 mb-2">关于插件系统</h4>
        <p className="text-xs text-blue-700">
          本工作台支持 WebAssembly (WASM) 插件系统。第三方开发者可以使用 Rust/C/C++ 编译算法插件，
          通过 WASM 运行时动态加载。插件可以访问所有后端 API，包括序列比对、系统发育分析、
          DuckDB 数据查询等功能。每个插件需要提供一个 JSON 元数据文件描述其功能。
        </p>
      </div>
    </div>
  );
};

export default PluginManager;
