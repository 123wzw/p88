import React, { useState } from 'react';
import Sidebar, { ViewType } from './components/Sidebar';
import GenomeBrowser from './components/GenomeBrowser';
import AlignmentView from './components/AlignmentView';
import PhylogeneticTreeEditor from './components/PhylogeneticTreeEditor';
import TaskQueue from './components/TaskQueue';
import PluginManager from './components/PluginManager';
import StatsPanel from './components/StatsPanel';
import SQLPanel from './components/SQLPanel';
import { useWorkbenchStore } from './store';
import { exportNexus, exportPhylip, downloadFile } from './utils/tauri';

const App: React.FC = () => {
  const [currentView, setCurrentView] = useState<ViewType>('browser');
  const { phylogeneticTree, alignmentResult, error, setError } = useWorkbenchStore();

  const handleExportNexus = async () => {
    if (!phylogeneticTree) return;
    try {
      const taxa = phylogeneticTree.nodes
        .filter((n) => n.name)
        .map((n) => n.name!);
      const content = await exportNexus(phylogeneticTree, taxa);
      downloadFile(content, 'tree.nex', 'text/plain');
    } catch (e) {
      setError('导出 NEXUS 失败');
    }
  };

  const handleExportPhylip = async () => {
    try {
      const sequences = [
        { name: 'seq1', sequence: 'ATCGATCGATCG' },
        { name: 'seq2', sequence: 'ATCGATCGATCA' },
        { name: 'seq3', sequence: 'ATCGATCGATCT' },
      ];
      const content = await exportPhylip(sequences);
      downloadFile(content, 'alignment.phy', 'text/plain');
    } catch (e) {
      setError('导出 PHYLIP 失败');
    }
  };

  const renderContent = () => {
    switch (currentView) {
      case 'browser':
        return <GenomeBrowser />;
      case 'alignment':
        return (
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-bold">序列比对结果</h2>
              <div className="flex gap-2">
                <button
                  onClick={handleExportPhylip}
                  className="px-3 py-1.5 text-sm border rounded hover:bg-gray-50"
                >
                  导出 PHYLIP
                </button>
              </div>
            </div>
            {alignmentResult ? (
              <div className="space-y-4">
                <div className="bg-white border rounded-lg p-4">
                  <h3 className="font-semibold mb-3">比对统计</h3>
                  <div className="grid grid-cols-6 gap-4">
                    <div>
                      <p className="text-xs text-gray-500">比对得分</p>
                      <p className="text-2xl font-bold text-blue-600">
                        {alignmentResult.score}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-gray-500">一致性</p>
                      <p className="text-2xl font-bold text-green-600">
                        {(alignmentResult.identity * 100).toFixed(1)}%
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-gray-500">空位</p>
                      <p className="text-2xl font-bold text-yellow-600">
                        {alignmentResult.gaps}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-gray-500">错配</p>
                      <p className="text-2xl font-bold text-red-600">
                        {alignmentResult.mismatches}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-gray-500">查询范围</p>
                      <p className="text-lg font-semibold">
                        {alignmentResult.query_start}-{alignmentResult.query_end}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-gray-500">参考范围</p>
                      <p className="text-lg font-semibold">
                        {alignmentResult.ref_start}-{alignmentResult.ref_end}
                      </p>
                    </div>
                  </div>
                </div>
                <div className="bg-white border rounded-lg p-4 overflow-x-auto">
                  <h3 className="font-semibold mb-3">比对详情</h3>
                  <div className="font-mono text-sm space-y-1">
                    <div className="flex">
                      <span className="w-20 text-gray-500 flex-shrink-0">Query:</span>
                      <span className="text-blue-600">{alignmentResult.query_alignment}</span>
                    </div>
                    <div className="flex">
                      <span className="w-20 text-gray-500 flex-shrink-0"></span>
                      <span className="text-gray-400">{alignmentResult.alignment_string}</span>
                    </div>
                    <div className="flex">
                      <span className="w-20 text-gray-500 flex-shrink-0">Ref:</span>
                      <span className="text-green-600">{alignmentResult.ref_alignment}</span>
                    </div>
                  </div>
                </div>
                <AlignmentView height={400} />
              </div>
            ) : (
              <div className="flex-1 flex items-center justify-center text-gray-400">
                <div className="text-center">
                  <p className="text-5xl mb-4">🔗</p>
                  <p className="text-lg">暂无比对结果</p>
                  <p className="text-sm mt-2">
                    使用左侧工具栏的"序列比对"工具开始比对
                  </p>
                </div>
              </div>
            )}
          </div>
        );
      case 'tree':
        return (
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-bold">系统发育树编辑器</h2>
              <div className="flex gap-2">
                <button
                  onClick={handleExportNexus}
                  disabled={!phylogeneticTree}
                  className="px-3 py-1.5 text-sm border rounded hover:bg-gray-50 disabled:opacity-50"
                >
                  导出 NEXUS
                </button>
              </div>
            </div>
            <PhylogeneticTreeEditor height={600} />
          </div>
        );
      case 'tasks':
        return <TaskQueue />;
      case 'plugins':
        return <PluginManager />;
      case 'stats':
        return <StatsPanel />;
      case 'sql':
        return <SQLPanel />;
      default:
        return null;
    }
  };

  return (
    <div className="flex h-screen bg-gray-100 overflow-hidden">
      <Sidebar currentView={currentView} onViewChange={setCurrentView} />

      <div className="flex-1 flex flex-col overflow-hidden">
        <header className="bg-white border-b px-6 py-3 flex items-center justify-between flex-shrink-0">
          <div className="flex items-center gap-4">
            <h1 className="text-lg font-semibold">
              {currentView === 'browser' && '基因组浏览器'}
              {currentView === 'alignment' && '序列比对'}
              {currentView === 'tree' && '系统发育树编辑器'}
              {currentView === 'tasks' && '任务队列'}
              {currentView === 'plugins' && '插件管理'}
              {currentView === 'stats' && '统计分析'}
              {currentView === 'sql' && 'SQL 查询'}
            </h1>
          </div>
          <div className="flex items-center gap-4">
            {error && (
              <div className="px-3 py-1 bg-red-100 text-red-700 text-sm rounded flex items-center gap-2">
                {error}
                <button onClick={() => setError(null)} className="hover:text-red-900">
                  ×
                </button>
              </div>
            )}
            <div className="text-sm text-gray-500">
              生物信息学序列比对可视化工作台 v1.0.0
            </div>
          </div>
        </header>

        <main className="flex-1 overflow-auto p-6">{renderContent()}</main>

        <footer className="bg-white border-t px-6 py-2 flex items-center justify-between text-xs text-gray-500 flex-shrink-0">
          <div className="flex items-center gap-6">
            <span>🧬 Tauri 2.0 + React 18 + WebGL2</span>
            <span>🦀 Rust 核心算法 (SIMD 加速)</span>
            <span>🐘 DuckDB 数据存储</span>
            <span>🔌 WASM 插件系统</span>
          </div>
          <div className="flex items-center gap-4">
            <span>平台: Windows/macOS/Linux (AppImage)</span>
          </div>
        </footer>
      </div>
    </div>
  );
};

export default App;
