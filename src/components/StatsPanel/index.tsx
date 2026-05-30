import React, { useState, useEffect, useMemo } from 'react';
import { useWorkbenchStore } from '../../store';
import { getAlignmentStats } from '../../utils/tauri';
import type { AlignmentStats, BamRecord } from '../../types';

const StatsPanel: React.FC = () => {
  const { bamRecords, alignmentStats, setAlignmentStats, setLoading } = useWorkbenchStore();
  const [selectedStat, setSelectedStat] = useState<'coverage' | 'quality' | 'length' | 'gc'>('coverage');

  useEffect(() => {
    if (bamRecords.length > 0) {
      loadStats();
    }
  }, [bamRecords.length]);

  const loadStats = async () => {
    if (bamRecords.length === 0) return;

    setLoading('stats', true);
    try {
      const refLength = Math.max(...bamRecords.map((r) => r.pos + r.seq.length));
      const stats = await getAlignmentStats(bamRecords, refLength);
      setAlignmentStats(stats);
    } catch (e) {
      console.error('Failed to load stats:', e);
    } finally {
      setLoading('stats', false);
    }
  };

  const qualityDistribution = useMemo(() => {
    const dist: Record<number, number> = {};
    for (const record of bamRecords) {
      dist[record.mapq] = (dist[record.mapq] || 0) + 1;
    }
    return Object.entries(dist)
      .map(([q, c]) => ({ quality: parseInt(q), count: c }))
      .sort((a, b) => a.quality - b.quality);
  }, [bamRecords]);

  const lengthDistribution = useMemo(() => {
    const dist: Record<number, number> = {};
    for (const record of bamRecords) {
      const len = record.seq.length;
      const bucket = Math.floor(len / 10) * 10;
      dist[bucket] = (dist[bucket] || 0) + 1;
    }
    return Object.entries(dist)
      .map(([l, c]) => ({ length: parseInt(l), count: c }))
      .sort((a, b) => a.length - b.length);
  }, [bamRecords]);

  const gcDistribution = useMemo(() => {
    const dist: Record<number, number> = {};
    for (const record of bamRecords) {
      const seq = record.seq.toUpperCase();
      const gc = (seq.match(/[GC]/g)?.length || 0) / seq.length;
      const bucket = Math.floor(gc * 20) * 5;
      dist[bucket] = (dist[bucket] || 0) + 1;
    }
    return Object.entries(dist)
      .map(([g, c]) => ({ gc: parseInt(g), count: c }))
      .sort((a, b) => a.gc - b.gc);
  }, [bamRecords]);

  const renderBarChart = (
    data: Array<{ label: string; value: number; color: string }>,
    height: number = 200
  ) => {
    if (data.length === 0) return null;

    const maxValue = Math.max(...data.map((d) => d.value), 1);
    const barWidth = 100 / data.length;

    return (
      <svg width="100%" height={height} preserveAspectRatio="none">
        {data.map((d, i) => {
          const barHeight = (d.value / maxValue) * (height - 30);
          return (
            <g key={i}>
              <rect
                x={`${i * barWidth + 1}%`}
                y={height - barHeight - 20}
                width={`${barWidth - 2}%`}
                height={barHeight}
                fill={d.color}
                rx={2}
              />
              <text
                x={`${i * barWidth + barWidth / 2}%`}
                y={height - 5}
                textAnchor="middle"
                fontSize={9}
                fill="#666"
              >
                {d.label}
              </text>
            </g>
          );
        })}
      </svg>
    );
  };

  const renderStatsCard = (
    title: string,
    value: string | number,
    icon: string,
    color: string
  ) => (
    <div className="p-4 bg-white border rounded-lg shadow-sm">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm text-gray-500">{title}</p>
          <p className={`text-2xl font-bold ${color}`}>{value}</p>
        </div>
        <span className="text-3xl">{icon}</span>
      </div>
    </div>
  );

  const chartData = useMemo(() => {
    switch (selectedStat) {
      case 'coverage':
        return qualityDistribution.map((d) => ({
          label: d.quality.toString(),
          value: d.count,
          color: d.quality >= 30 ? '#2ecc71' : d.quality >= 20 ? '#f39c12' : '#e74c3c',
        }));
      case 'quality':
        return qualityDistribution.map((d) => ({
          label: d.quality.toString(),
          value: d.count,
          color: d.quality >= 30 ? '#2ecc71' : d.quality >= 20 ? '#f39c12' : '#e74c3c',
        }));
      case 'length':
        return lengthDistribution.map((d) => ({
          label: `${d.length}-${d.length + 10}`,
          value: d.count,
          color: '#3498db',
        }));
      case 'gc':
        return gcDistribution.map((d) => ({
          label: `${d.gc}-${d.gc + 5}%`,
          value: d.count,
          color: '#9b59b6',
        }));
      default:
        return [];
    }
  }, [selectedStat, qualityDistribution, lengthDistribution, gcDistribution]);

  const loadSampleStats = () => {
    const sampleStats: AlignmentStats = {
      total_reads: 125847,
      mapped_reads: 121456,
      unmapped_reads: 4391,
      average_quality: 38.7,
      average_length: 151,
      gc_content: 0.423,
      duplicate_rate: 0.085,
    };
    setAlignmentStats(sampleStats);

    const sampleRecords: BamRecord[] = [];
    for (let i = 0; i < 1000; i++) {
      sampleRecords.push({
        qname: `sample_${i}`,
        flag: Math.random() > 0.05 ? 0 : 16,
        rname: 'chr1',
        pos: Math.floor(Math.random() * 100000) + 1,
        mapq: Math.floor(Math.random() * 40 + 20),
        cigar: '150M',
        rnext: '*',
        pnext: 0,
        tlen: 0,
        seq: 'ATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCG',
        qual: 'FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF',
        tags: {},
      });
    }
    useWorkbenchStore.getState().setBamRecords(sampleRecords);
  };

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-xl font-bold">统计分析</h2>
        <div className="flex items-center gap-2">
          <button
            onClick={loadSampleStats}
            className="px-3 py-1.5 text-sm border rounded hover:bg-gray-50"
          >
            加载示例数据
          </button>
          <button
            onClick={loadStats}
            className="px-4 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700"
          >
            重新计算
          </button>
        </div>
      </div>

      {alignmentStats ? (
        <div className="space-y-6">
          <div className="grid grid-cols-4 gap-4">
            {renderStatsCard(
              '总 Reads 数',
              alignmentStats.total_reads.toLocaleString(),
              '📊',
              'text-blue-600'
            )}
            {renderStatsCard(
              '比对率',
              `${((alignmentStats.mapped_reads / alignmentStats.total_reads) * 100).toFixed(2)}%`,
              '🎯',
              'text-green-600'
            )}
            {renderStatsCard(
              '平均质量值',
              alignmentStats.average_quality.toFixed(1),
              '⭐',
              'text-yellow-600'
            )}
            {renderStatsCard(
              'GC 含量',
              `${(alignmentStats.gc_content * 100).toFixed(1)}%`,
              '🧬',
              'text-purple-600'
            )}
          </div>

          <div className="grid grid-cols-3 gap-4">
            {renderStatsCard(
              '已比对 Reads',
              alignmentStats.mapped_reads.toLocaleString(),
              '✅',
              'text-green-600'
            )}
            {renderStatsCard(
              '未比对 Reads',
              alignmentStats.unmapped_reads.toLocaleString(),
              '❌',
              'text-red-600'
            )}
            {renderStatsCard(
              '重复率',
              `${(alignmentStats.duplicate_rate * 100).toFixed(2)}%`,
              '🔄',
              'text-orange-600'
            )}
          </div>

          <div className="bg-white border rounded-lg p-4">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-semibold">分布图表</h3>
              <div className="flex items-center gap-2">
                {[
                  { id: 'quality', label: '质量分布' },
                  { id: 'length', label: '长度分布' },
                  { id: 'gc', label: 'GC 分布' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => setSelectedStat(tab.id as any)}
                    className={`px-3 py-1 text-sm rounded ${
                      selectedStat === tab.id
                        ? 'bg-blue-100 text-blue-700'
                        : 'hover:bg-gray-100'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>
            {bamRecords.length > 0 ? (
              renderBarChart(chartData)
            ) : (
              <div className="h-48 flex items-center justify-center text-gray-400">
                暂无数据，请先加载 BAM 文件
              </div>
            )}
          </div>

          <div className="bg-white border rounded-lg p-4">
            <h3 className="font-semibold mb-4">详细统计</h3>
            <div className="grid grid-cols-2 gap-x-8 gap-y-2">
              <div className="flex justify-between text-sm">
                <span className="text-gray-500">总 Reads 数:</span>
                <span className="font-mono">{alignmentStats.total_reads.toLocaleString()}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-gray-500">已比对 Reads:</span>
                <span className="font-mono text-green-600">
                  {alignmentStats.mapped_reads.toLocaleString()}
                </span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-gray-500">未比对 Reads:</span>
                <span className="font-mono text-red-600">
                  {alignmentStats.unmapped_reads.toLocaleString()}
                </span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-gray-500">比对率:</span>
                <span className="font-mono">
                  {((alignmentStats.mapped_reads / alignmentStats.total_reads) * 100).toFixed(3)}%
                </span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-gray-500">平均质量值:</span>
                <span className="font-mono">Q{alignmentStats.average_quality.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-gray-500">平均读长:</span>
                <span className="font-mono">{alignmentStats.average_length.toFixed(1)} bp</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-gray-500">GC 含量:</span>
                <span className="font-mono">{(alignmentStats.gc_content * 100).toFixed(2)}%</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-gray-500">重复率:</span>
                <span className="font-mono">{(alignmentStats.duplicate_rate * 100).toFixed(3)}%</span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="bg-white border rounded-lg p-4">
              <h3 className="font-semibold mb-3">质量阈值分布</h3>
              <div className="space-y-3">
                {[
                  { label: 'Q30 (高质量)', min: 30, color: 'bg-green-500' },
                  { label: 'Q20-Q30 (中等质量)', min: 20, max: 30, color: 'bg-yellow-500' },
                  { label: 'Q0-Q20 (低质量)', max: 20, color: 'bg-red-500' },
                ].map((q, i) => {
                  const count = qualityDistribution.filter(
                    (d) =>
                      d.quality >= (q.min || 0) && d.quality < (q.max || Infinity)
                  ).reduce((sum, d) => sum + d.count, 0);
                  const percent = bamRecords.length > 0 ? (count / bamRecords.length) * 100 : 0;
                  return (
                    <div key={i}>
                      <div className="flex justify-between text-xs mb-1">
                        <span className="text-gray-600">{q.label}</span>
                        <span className="font-mono">{percent.toFixed(1)}%</span>
                      </div>
                      <div className="w-full h-2 bg-gray-200 rounded-full overflow-hidden">
                        <div
                          className={`h-full ${q.color} rounded-full`}
                          style={{ width: `${percent}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="bg-white border rounded-lg p-4">
              <h3 className="font-semibold mb-3">链分布</h3>
              {bamRecords.length > 0 && (
                <>
                  <div className="space-y-4">
                    {[
                      { label: '正向链 (+)', flag: 0, color: 'bg-blue-500' },
                      { label: '反向链 (-)', flag: 16, color: 'bg-orange-500' },
                    ].map((s, i) => {
                      const count = bamRecords.filter((r) => (r.flag & 16) === s.flag).length;
                      const percent = (count / bamRecords.length) * 100;
                      return (
                        <div key={i}>
                          <div className="flex justify-between text-xs mb-1">
                            <span className="text-gray-600">{s.label}</span>
                            <span className="font-mono">{count.toLocaleString()} ({percent.toFixed(1)}%)</span>
                          </div>
                          <div className="w-full h-4 bg-gray-200 rounded overflow-hidden">
                            <div
                              className={`h-full ${s.color} rounded`}
                              style={{ width: `${percent}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div className="mt-4 pt-4 border-t text-xs text-gray-500">
                    <p>正向/反向链比例: {(bamRecords.filter((r) => (r.flag & 16) === 0).length / Math.max(bamRecords.filter((r) => (r.flag & 16) === 16).length, 1)).toFixed(2)}</p>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex-1 flex items-center justify-center text-gray-400">
          <div className="text-center">
            <p className="text-5xl mb-4">📊</p>
            <p className="text-lg">暂无统计数据</p>
            <p className="text-sm mt-2">点击"加载示例数据"或加载 BAM 文件开始分析</p>
          </div>
        </div>
      )}
    </div>
  );
};

export default StatsPanel;
