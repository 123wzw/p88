import React, { useState } from 'react';
import { useWorkbenchStore } from '../../store';
import { parseBam, alignSequences, buildPhylogeneticTree, submitTask, parseNewick } from '../../utils/tauri';
import type { AlignmentParams, BamRecord, TaskType } from '../../types';

type ViewType = 'browser' | 'alignment' | 'tree' | 'tasks' | 'plugins' | 'stats' | 'sql';

interface SidebarProps {
  currentView: ViewType;
  onViewChange: (view: ViewType) => void;
}

const Sidebar: React.FC<SidebarProps> = ({ currentView, onViewChange }) => {
  const { setBamRecords, setAlignmentResult, setLoading, addTask } = useWorkbenchStore();
  const [showAlignDialog, setShowAlignDialog] = useState(false);
  const [showTreeDialog, setShowTreeDialog] = useState(false);
  const [alignParams, setAlignParams] = useState<AlignmentParams>({
    match_score: 2,
    mismatch_score: -1,
    gap_open: -2,
    gap_extend: -1,
    band_width: 50,
    use_simd: true,
  });
  const [querySeq, setQuerySeq] = useState('');
  const [refSeq, setRefSeq] = useState('');
  const [treeInput, setTreeInput] = useState('');
  const [treeMethod, setTreeMethod] = useState('rapidnj');
  const [bootstrapReplicates, setBootstrapReplicates] = useState(100);

  const handleFileOpen = async () => {
    try {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.bam,.sam,.cram,.fasta,.fa,.fastq,.fq,.newick,.nwk,.nex,.phy';

      input.onchange = async (e: Event) => {
        const target = e.target as HTMLInputElement;
        const file = target.files?.[0];
        if (!file) return;

        const fileName = file.name.toLowerCase();
        setLoading('file', true);

        try {
          if (fileName.endsWith('.bam') || fileName.endsWith('.cram')) {
            const filePath = (file as any).path || (file as any).webkitRelativePath || file.name;
            const records = await parseBam(filePath);
            setBamRecords(records);
            onViewChange('browser');
          } else if (fileName.endsWith('.newick') || fileName.endsWith('.nwk')) {
            const text = await file.text();
            const parsedTree = await parseNewick(text.trim());
            useWorkbenchStore.getState().setPhylogeneticTree(parsedTree);
            onViewChange('tree');
          }

          const taskId = await submitTask({
            task_type: fileName.endsWith('.bam') || fileName.endsWith('.cram') ? 'BamParsing' : 'Alignment' as TaskType,
            name: `解析文件: ${file.name}`,
            description: `正在解析文件 ${file.name}`,
            parameters: { fileName, fileSize: file.size },
            priority: 5,
            started_at: null,
            completed_at: null,
            checkpoint: null,
            depends_on: [],
          });

          addTask({
            id: taskId,
            task_type: fileName.endsWith('.bam') || fileName.endsWith('.cram') ? 'BamParsing' : 'Alignment' as TaskType,
            name: `解析文件: ${file.name}`,
            description: `正在解析文件 ${file.name}`,
            parameters: { fileName, fileSize: file.size },
            status: { type: 'Running', progress: 50, message: '正在处理...' },
            priority: 5,
            created_at: new Date().toISOString(),
            started_at: new Date().toISOString(),
            completed_at: null,
            checkpoint: null,
            depends_on: [],
          });
        } catch (e) {
          console.error('File error:', e);
        } finally {
          setLoading('file', false);
        }
      };

      input.click();
    } catch (e) {
      console.error('File open error:', e);
    }
  };

  const handleLoadSampleBam = () => {
    const sampleRecords: BamRecord[] = [];
    const ref = 'ATCGATCGATCGATCGATCGATCGATCGATCGATCGATCG';
    const bases = ['A', 'T', 'G', 'C'];

    for (let i = 0; i < 500; i++) {
      const pos = Math.floor(Math.random() * 10000) + 1;
      const seqLen = Math.floor(Math.random() * 50) + 50;
      let seq = '';
      for (let j = 0; j < seqLen; j++) {
        const refPos = (pos + j - 1) % ref.length;
        if (Math.random() > 0.95) {
          seq += bases[Math.floor(Math.random() * 4)];
        } else {
          seq += ref[refPos];
        }
      }

      sampleRecords.push({
        qname: `read_${i}`,
        flag: Math.random() > 0.5 ? 0 : 16,
        rname: 'chr1',
        pos,
        mapq: Math.floor(Math.random() * 60),
        cigar: `${seqLen}M`,
        rnext: '*',
        pnext: 0,
        tlen: 0,
        seq,
        qual: seq.split('').map(() => String.fromCharCode(33 + Math.floor(Math.random() * 40))).join(''),
        tags: {},
      });
    }

    setBamRecords(sampleRecords);
    onViewChange('browser');
  };

  const handleAlign = async () => {
    if (!querySeq.trim() || !refSeq.trim()) return;

    setLoading('align', true);
    try {
      const result = await alignSequences(querySeq.trim().toUpperCase(), refSeq.trim().toUpperCase(), alignParams);
      setAlignmentResult(result);
      onViewChange('alignment');
      setShowAlignDialog(false);
    } catch (e) {
      console.error('Alignment error:', e);
    } finally {
      setLoading('align', false);
    }
  };

  const handleBuildTree = async () => {
    if (!treeInput.trim()) return;

    const sequences = treeInput
      .split('\n')
      .filter((l) => l.trim())
      .map((l, i) => {
        const [name, seq] = l.split('\t');
        return { name: name || `seq_${i}`, sequence: (seq || l).toUpperCase() };
      });

    if (sequences.length < 2) return;

    setLoading('tree', true);
    try {
      const tree = await buildPhylogeneticTree(sequences, treeMethod, bootstrapReplicates);
      useWorkbenchStore.getState().setPhylogeneticTree(tree);
      onViewChange('tree');
      setShowTreeDialog(false);
    } catch (e) {
      console.error('Tree build error:', e);
    } finally {
      setLoading('tree', false);
    }
  };

  const menuItems: { id: ViewType; icon: string; label: string }[] = [
    { id: 'browser', icon: '🧬', label: '基因组浏览器' },
    { id: 'alignment', icon: '🔗', label: '序列比对' },
    { id: 'tree', icon: '🌳', label: '系统发育树' },
    { id: 'tasks', icon: '📋', label: '任务队列' },
    { id: 'plugins', icon: '🔌', label: '插件管理' },
    { id: 'stats', icon: '📊', label: '统计分析' },
    { id: 'sql', icon: '💾', label: 'SQL 查询' },
  ];

  return (
    <div className="w-64 bg-gray-900 text-white flex flex-col h-full">
      <div className="p-4 border-b border-gray-700">
        <h1 className="text-xl font-bold flex items-center gap-2">
          <span className="text-2xl">🧬</span>
          BioAlign Workbench
        </h1>
        <p className="text-xs text-gray-400 mt-1">v1.0.0 | Tauri 2.0</p>
      </div>

      <div className="p-3 space-y-2">
        <button
          onClick={handleFileOpen}
          className="w-full px-4 py-2.5 bg-blue-600 hover:bg-blue-700 rounded text-sm font-medium flex items-center justify-center gap-2 transition-colors"
        >
          <span>📁</span>
          打开文件
        </button>
        <button
          onClick={handleLoadSampleBam}
          className="w-full px-4 py-2 bg-gray-700 hover:bg-gray-600 rounded text-sm flex items-center justify-center gap-2 transition-colors"
        >
          <span>📊</span>
          加载示例数据
        </button>
      </div>

      <div className="px-3 py-2">
        <p className="text-xs text-gray-500 uppercase tracking-wider mb-2">工具</p>
        <div className="space-y-1">
          <button
            onClick={() => setShowAlignDialog(true)}
            className="w-full px-3 py-2 bg-gray-800 hover:bg-gray-700 rounded text-sm text-left flex items-center gap-2 transition-colors"
          >
            <span>🔀</span>
            序列比对
          </button>
          <button
            onClick={() => setShowTreeDialog(true)}
            className="w-full px-3 py-2 bg-gray-800 hover:bg-gray-700 rounded text-sm text-left flex items-center gap-2 transition-colors"
          >
            <span>🌲</span>
            构建发育树
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-2">
        <p className="text-xs text-gray-500 uppercase tracking-wider mb-2">视图</p>
        <nav className="space-y-1">
          {menuItems.map((item) => (
            <button
              key={item.id}
              onClick={() => onViewChange(item.id)}
              className={`w-full px-3 py-2.5 rounded text-sm text-left flex items-center gap-3 transition-colors ${
                currentView === item.id
                  ? 'bg-blue-600 text-white'
                  : 'text-gray-300 hover:bg-gray-800'
              }`}
            >
              <span className="text-lg">{item.icon}</span>
              {item.label}
            </button>
          ))}
        </nav>
      </div>

      <div className="p-3 border-t border-gray-700">
        <div className="text-xs text-gray-400 space-y-1">
          <p className="flex justify-between">
            <span>平台:</span>
            <span className="text-gray-300">Windows/macOS/Linux</span>
          </p>
          <p className="flex justify-between">
            <span>后端:</span>
            <span className="text-gray-300">Rust + DuckDB</span>
          </p>
          <p className="flex justify-between">
            <span>渲染:</span>
            <span className="text-gray-300">WebGL + SVG</span>
          </p>
        </div>
      </div>

      {showAlignDialog && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg shadow-xl w-[500px] max-h-[80vh] overflow-y-auto">
            <div className="p-4 border-b flex items-center justify-between">
              <h3 className="font-bold text-lg">序列比对 (Smith-Waterman)</h3>
              <button
                onClick={() => setShowAlignDialog(false)}
                className="text-gray-400 hover:text-gray-600 text-2xl leading-none"
              >
                ×
              </button>
            </div>
            <div className="p-4 space-y-4">
              <div>
                <label className="block text-sm font-medium mb-1">查询序列</label>
                <textarea
                  value={querySeq}
                  onChange={(e) => setQuerySeq(e.target.value)}
                  placeholder="例如: ATCGATCG..."
                  className="w-full h-24 p-2 border rounded font-mono text-sm"
                />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">参考序列</label>
                <textarea
                  value={refSeq}
                  onChange={(e) => setRefSeq(e.target.value)}
                  placeholder="例如: ATCGATCG..."
                  className="w-full h-24 p-2 border rounded font-mono text-sm"
                />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs text-gray-600 mb-1">匹配得分</label>
                  <input
                    type="number"
                    value={alignParams.match_score}
                    onChange={(e) => setAlignParams({ ...alignParams, match_score: parseInt(e.target.value) || 0 })}
                    className="w-full px-2 py-1 border rounded text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-gray-600 mb-1">错配罚分</label>
                  <input
                    type="number"
                    value={alignParams.mismatch_score}
                    onChange={(e) => setAlignParams({ ...alignParams, mismatch_score: parseInt(e.target.value) || 0 })}
                    className="w-full px-2 py-1 border rounded text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-gray-600 mb-1">带宽</label>
                  <input
                    type="number"
                    value={alignParams.band_width}
                    onChange={(e) => setAlignParams({ ...alignParams, band_width: parseInt(e.target.value) || 0 })}
                    className="w-full px-2 py-1 border rounded text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-gray-600 mb-1">gap open</label>
                  <input
                    type="number"
                    value={alignParams.gap_open}
                    onChange={(e) => setAlignParams({ ...alignParams, gap_open: parseInt(e.target.value) || 0 })}
                    className="w-full px-2 py-1 border rounded text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-gray-600 mb-1">gap extend</label>
                  <input
                    type="number"
                    value={alignParams.gap_extend}
                    onChange={(e) => setAlignParams({ ...alignParams, gap_extend: parseInt(e.target.value) || 0 })}
                    className="w-full px-2 py-1 border rounded text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-gray-600 mb-1">SIMD 加速</label>
                  <select
                    value={alignParams.use_simd ? 'true' : 'false'}
                    onChange={(e) => setAlignParams({ ...alignParams, use_simd: e.target.value === 'true' })}
                    className="w-full px-2 py-1 border rounded text-sm"
                  >
                    <option value="true">启用</option>
                    <option value="false">禁用</option>
                  </select>
                </div>
              </div>
            </div>
            <div className="p-4 border-t flex justify-end gap-2">
              <button
                onClick={() => setShowAlignDialog(false)}
                className="px-4 py-2 border rounded hover:bg-gray-50"
              >
                取消
              </button>
              <button
                onClick={handleAlign}
                className="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700"
              >
                开始比对
              </button>
            </div>
          </div>
        </div>
      )}

      {showTreeDialog && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg shadow-xl w-[500px] max-h-[80vh] overflow-y-auto">
            <div className="p-4 border-b flex items-center justify-between">
              <h3 className="font-bold text-lg">构建系统发育树</h3>
              <button
                onClick={() => setShowTreeDialog(false)}
                className="text-gray-400 hover:text-gray-600 text-2xl leading-none"
              >
                ×
              </button>
            </div>
            <div className="p-4 space-y-4">
              <div>
                <label className="block text-sm font-medium mb-1">输入序列（名称\t序列，每行一条）</label>
                <textarea
                  value={treeInput}
                  onChange={(e) => setTreeInput(e.target.value)}
                  placeholder="seq1\tATCGATCG...\nseq2\tATCGATCG...\nseq3\tATCGATCG..."
                  className="w-full h-32 p-2 border rounded font-mono text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-gray-600 mb-1">构建方法</label>
                  <select
                    value={treeMethod}
                    onChange={(e) => setTreeMethod(e.target.value)}
                    className="w-full px-2 py-1 border rounded text-sm"
                  >
                    <option value="rapidnj">RapidNJ (快速邻居连接)</option>
                    <option value="nj">Neighbor-Joining (标准邻居连接)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-gray-600 mb-1">Bootstrap 重复</label>
                  <input
                    type="number"
                    value={bootstrapReplicates}
                    onChange={(e) => setBootstrapReplicates(parseInt(e.target.value) || 0)}
                    min={0}
                    max={1000}
                    className="w-full px-2 py-1 border rounded text-sm"
                  />
                </div>
              </div>
              <div className="p-3 bg-blue-50 rounded text-xs text-blue-700">
                <p><strong>提示:</strong> 至少需要 2 条序列才能构建发育树。Bootstrap 值为 0 时不进行置信度检验。</p>
              </div>
            </div>
            <div className="p-4 border-t flex justify-end gap-2">
              <button
                onClick={() => setShowTreeDialog(false)}
                className="px-4 py-2 border rounded hover:bg-gray-50"
              >
                取消
              </button>
              <button
                onClick={handleBuildTree}
                className="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700"
              >
                构建树
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Sidebar;
export type { ViewType };
