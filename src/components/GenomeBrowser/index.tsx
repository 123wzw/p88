import React, { useState, useEffect, useRef } from 'react';
import { useWorkbenchStore } from '../../store';
import type { CoverageData, VariationFrequency, SyntenyRegion, TrackConfig } from '../../types';
import AlignmentView from '../AlignmentView';

const GenomeBrowser: React.FC = () => {
  const {
    viewState,
    setViewState,
    coverageData,
    variationData,
    syntenyRegions,
    scrollPosition,
    setScrollPosition,
    toggleTrack,
  } = useWorkbenchStore();

  const containerRef = useRef<HTMLDivElement>(null);
  const [selectedRegion, setSelectedRegion] = useState<{ start: number; end: number } | null>(null);
  const [isSelecting, setIsSelecting] = useState(false);
  const [selectionStart, setSelectionStart] = useState(0);

  const { chromosome, start, end, zoom, tracks } = viewState;

  const visibleBases = end - start;
  const pixelsPerBase = containerRef.current ? containerRef.current.clientWidth / visibleBases : 1;

  useEffect(() => {
    const alignmentScroll = scrollPosition.alignment;
    const browserScroll = scrollPosition.browser;

    if (Math.abs(alignmentScroll - browserScroll) > 1) {
      setScrollPosition('browser', alignmentScroll);
      setViewState({
        start: Math.floor(alignmentScroll),
        end: Math.floor(alignmentScroll + visibleBases),
      });
    }
  }, [scrollPosition.alignment]);



  const handleTrackMouseDown = (e: React.MouseEvent) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const genomePos = start + x / pixelsPerBase;

    setIsSelecting(true);
    setSelectionStart(genomePos);
    setSelectedRegion({ start: genomePos, end: genomePos });
  };

  const handleTrackMouseMove = (e: React.MouseEvent) => {
    if (!isSelecting || !containerRef.current) return;

    const rect = containerRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const genomePos = start + x / pixelsPerBase;

    setSelectedRegion({
      start: Math.min(selectionStart, genomePos),
      end: Math.max(selectionStart, genomePos),
    });
  };

  const handleTrackMouseUp = () => {
    setIsSelecting(false);
  };

  const handleZoomIn = () => {
    const center = (start + end) / 2;
    const newWidth = (end - start) / 1.5;
    setViewState({
      start: Math.floor(center - newWidth / 2),
      end: Math.floor(center + newWidth / 2),
      zoom: zoom * 1.5,
    });
  };

  const handleZoomOut = () => {
    const center = (start + end) / 2;
    const newWidth = (end - start) * 1.5;
    setViewState({
      start: Math.floor(center - newWidth / 2),
      end: Math.floor(center + newWidth / 2),
      zoom: zoom / 1.5,
    });
  };

  const handlePan = (direction: 'left' | 'right') => {
    const offset = (end - start) * 0.25 * (direction === 'left' ? -1 : 1);
    setViewState({
      start: Math.floor(start + offset),
      end: Math.floor(end + offset),
    });
    setScrollPosition('browser', start + offset);
  };

  const getMaxCoverage = () => {
    if (coverageData.length === 0) return 100;
    return Math.max(...coverageData.map((c) => c.depth), 1);
  };

  const renderCoverageTrack = (track: TrackConfig) => {
    if (!track.visible) return null;

    const maxCoverage = getMaxCoverage();
    const visibleCoverage = coverageData.filter(
      (c) => c.position >= start && c.position <= end
    );

    return (
      <div key={track.id} className="border-t">
        <div className="flex items-center justify-between px-2 py-1 bg-gray-50 text-xs">
          <span className="font-medium">{track.name}</span>
          <div className="flex items-center gap-2">
            <span className="text-gray-500">Max: {maxCoverage}</span>
            <button
              onClick={() => toggleTrack(track.id)}
              className="text-gray-400 hover:text-gray-600"
            >
              ✕
            </button>
          </div>
        </div>
        <div
          className="relative bg-white"
          style={{ height: track.height }}
          onMouseDown={handleTrackMouseDown}
          onMouseMove={handleTrackMouseMove}
          onMouseUp={handleTrackMouseUp}
          onMouseLeave={handleTrackMouseUp}
        >
          <svg width="100%" height="100%" preserveAspectRatio="none">
            {visibleCoverage.map((cov, i) => {
              const x = ((cov.position - start) / visibleBases) * 100;
              const height = (cov.depth / maxCoverage) * track.height;
              const y = track.height - height;

              const color =
                cov.depth > maxCoverage * 0.8
                  ? '#e74c3c'
                  : cov.depth > maxCoverage * 0.5
                  ? '#f39c12'
                  : '#3498db';

              return (
                <rect
                  key={i}
                  x={`${x}%`}
                  y={y}
                  width={`${100 / visibleBases}%`}
                  height={height}
                  fill={color}
                  opacity={0.8}
                />
              );
            })}
          </svg>

          {selectedRegion && (
            <div
              className="absolute top-0 bottom-0 bg-blue-500 opacity-20 pointer-events-none"
              style={{
                left: `${((selectedRegion.start - start) / visibleBases) * 100}%`,
                width: `${((selectedRegion.end - selectedRegion.start) / visibleBases) * 100}%`,
              }}
            />
          )}
        </div>
      </div>
    );
  };

  const renderVariantsTrack = (track: TrackConfig) => {
    if (!track.visible) return null;

    const visibleVariants = variationData.filter(
      (v) => v.position >= start && v.position <= end
    );

    return (
      <div key={track.id} className="border-t">
        <div className="flex items-center justify-between px-2 py-1 bg-gray-50 text-xs">
          <span className="font-medium">{track.name}</span>
          <div className="flex items-center gap-2">
            <span className="text-gray-500">{visibleVariants.length} variants</span>
            <button
              onClick={() => toggleTrack(track.id)}
              className="text-gray-400 hover:text-gray-600"
            >
              ✕
            </button>
          </div>
        </div>
        <div
          className="relative bg-white"
          style={{ height: track.height }}
          onMouseDown={handleTrackMouseDown}
          onMouseMove={handleTrackMouseMove}
          onMouseUp={handleTrackMouseUp}
          onMouseLeave={handleTrackMouseUp}
        >
          <svg width="100%" height="100%" preserveAspectRatio="none">
            {visibleVariants.map((v, i) => {
              const x = ((v.position - start) / visibleBases) * 100;
              const color =
                v.frequency > 0.8
                  ? '#e74c3c'
                  : v.frequency > 0.5
                  ? '#e67e22'
                  : v.frequency > 0.2
                  ? '#f1c40f'
                  : '#95a5a6';

              return (
                <g key={i}>
                  <line
                    x1={`${x}%`}
                    y1={0}
                    x2={`${x}%`}
                    y2={track.height}
                    stroke={color}
                    strokeWidth={2}
                    opacity={0.7}
                  />
                  <circle
                    cx={`${x}%`}
                    cy={track.height * 0.5}
                    r={4 + v.frequency * 4}
                    fill={color}
                    opacity={0.9}
                  />
                </g>
              );
            })}
          </svg>

          {selectedRegion && (
            <div
              className="absolute top-0 bottom-0 bg-blue-500 opacity-20 pointer-events-none"
              style={{
                left: `${((selectedRegion.start - start) / visibleBases) * 100}%`,
                width: `${((selectedRegion.end - selectedRegion.start) / visibleBases) * 100}%`,
              }}
            />
          )}
        </div>
      </div>
    );
  };

  const renderSyntenyTrack = (track: TrackConfig) => {
    if (!track.visible) return null;

    const speciesList = Array.from(new Set(syntenyRegions.map((s) => s.species2)));
    const speciesHeight = track.height / Math.max(speciesList.length, 1);

    return (
      <div key={track.id} className="border-t">
        <div className="flex items-center justify-between px-2 py-1 bg-gray-50 text-xs">
          <span className="font-medium">{track.name}</span>
          <div className="flex items-center gap-2">
            <span className="text-gray-500">{syntenyRegions.length} regions</span>
            <button
              onClick={() => toggleTrack(track.id)}
              className="text-gray-400 hover:text-gray-600"
            >
              ✕
            </button>
          </div>
        </div>
        <div
          className="relative bg-white"
          style={{ height: track.height }}
          onMouseDown={handleTrackMouseDown}
          onMouseMove={handleTrackMouseMove}
          onMouseUp={handleTrackMouseUp}
          onMouseLeave={handleTrackMouseUp}
        >
          <svg width="100%" height="100%" preserveAspectRatio="none">
            {speciesList.map((species, speciesIndex) => {
              const yOffset = speciesIndex * speciesHeight;
              const regions = syntenyRegions.filter((s) => s.species2 === species);

              return (
                <g key={species}>
                  <text x={5} y={yOffset + 15} fontSize={10} fill="#666">
                    {species}
                  </text>

                  {regions.map((region, i) => {
                    const x1 = ((region.start1 - start) / visibleBases) * 100;
                    const x2 = ((region.end1 - start) / visibleBases) * 100;
                    const width = x2 - x1;

                    const y1 = yOffset + speciesHeight * 0.3;
                    const y2 = yOffset + speciesHeight * 0.7;

                    return (
                      <g key={i}>
                        <rect
                          x={`${x1}%`}
                          y={y1}
                          width={`${width}%`}
                          height={y2 - y1}
                          fill={region.color}
                          opacity={0.6}
                          rx={2}
                        />
                        {region.strand === '-' && (
                          <text
                            x={`${(x1 + x2) / 2}%`}
                            y={yOffset + speciesHeight * 0.65}
                            textAnchor="middle"
                            fontSize={10}
                            fill="#fff"
                          >
                            ←
                          </text>
                        )}
                      </g>
                    );
                  })}
                </g>
              );
            })}
          </svg>

          {selectedRegion && (
            <div
              className="absolute top-0 bottom-0 bg-blue-500 opacity-20 pointer-events-none"
              style={{
                left: `${((selectedRegion.start - start) / visibleBases) * 100}%`,
                width: `${((selectedRegion.end - selectedRegion.start) / visibleBases) * 100}%`,
              }}
            />
          )}
        </div>
      </div>
    );
  };

  const renderAlignmentTrack = (track: TrackConfig) => {
    if (!track.visible) return null;

    return (
      <div key={track.id} className="border-t">
        <div className="flex items-center justify-between px-2 py-1 bg-gray-50 text-xs">
          <span className="font-medium">{track.name}</span>
          <button
            onClick={() => toggleTrack(track.id)}
            className="text-gray-400 hover:text-gray-600"
          >
            ✕
          </button>
        </div>
        <div style={{ height: track.height }}>
          <AlignmentView height={track.height - 32} />
        </div>
      </div>
    );
  };

  const renderTrack = (track: TrackConfig) => {
    switch (track.type) {
      case 'alignment':
        return renderAlignmentTrack(track);
      case 'coverage':
        return renderCoverageTrack(track);
      case 'variants':
        return renderVariantsTrack(track);
      case 'synteny':
        return renderSyntenyTrack(track);
      default:
        return null;
    }
  };

  const renderRuler = () => {
    const ticks = [];
    const tickInterval = Math.pow(10, Math.floor(Math.log10(visibleBases / 10)));

    for (let pos = Math.ceil(start / tickInterval) * tickInterval; pos <= end; pos += tickInterval) {
      const x = ((pos - start) / visibleBases) * 100;
      ticks.push(
        <g key={pos}>
          <line
            x1={`${x}%`}
            y1={0}
            x2={`${x}%`}
            y2={10}
            stroke="#999"
            strokeWidth={1}
          />
          <text
            x={`${x}%`}
            y={22}
            textAnchor="middle"
            fontSize={9}
            fill="#666"
          >
            {pos.toLocaleString()}
          </text>
        </g>
      );
    }

    return (
      <div className="h-8 border-b bg-gray-50">
        <svg width="100%" height="100%" preserveAspectRatio="none">
          {ticks}
        </svg>
      </div>
    );
  };

  const loadSampleData = () => {
    const sampleCoverage: CoverageData[] = [];
    const sampleVariants: VariationFrequency[] = [];
    const sampleSynteny: SyntenyRegion[] = [];

    for (let i = 0; i < 1000; i++) {
      const pos = start + i * 10;
      sampleCoverage.push({
        chromosome,
        position: pos,
        depth: Math.floor(Math.random() * 100 + 20),
        forward_strand: Math.floor(Math.random() * 50 + 10),
        reverse_strand: Math.floor(Math.random() * 50 + 10),
      });
    }

    for (let i = 0; i < 50; i++) {
      const pos = start + Math.floor(Math.random() * visibleBases);
      sampleVariants.push({
        chromosome,
        position: pos,
        reference_base: ['A', 'T', 'G', 'C'][Math.floor(Math.random() * 4)],
        variant_base: ['A', 'T', 'G', 'C'][Math.floor(Math.random() * 4)],
        total_depth: Math.floor(Math.random() * 100 + 10),
        variant_count: Math.floor(Math.random() * 50 + 5),
        frequency: Math.random(),
        quality: Math.random() * 100,
      });
    }

    const colors = ['#e74c3c', '#3498db', '#2ecc71', '#f39c12', '#9b59b6', '#1abc9c'];
    const species = ['Pan troglodytes', 'Gorilla gorilla', 'Pongo abelii', 'Macaca mulatta'];
    for (let i = 0; i < 20; i++) {
      const regionStart = start + Math.floor(Math.random() * (visibleBases - 5000));
      const regionEnd = regionStart + Math.floor(Math.random() * 5000 + 1000);
      sampleSynteny.push({
        id: `syn-${i}`,
        species1: 'Homo sapiens',
        chr1: chromosome,
        start1: regionStart,
        end1: regionEnd,
        species2: species[i % species.length],
        chr2: `chr${Math.floor(Math.random() * 22 + 1)}`,
        start2: Math.floor(Math.random() * 1000000),
        end2: Math.floor(Math.random() * 1000000 + 5000),
        strand: Math.random() > 0.5 ? '+' : '-',
        color: colors[i % colors.length],
      });
    }

    useWorkbenchStore.getState().setCoverageData(sampleCoverage);
    useWorkbenchStore.getState().setVariationData(sampleVariants);
    useWorkbenchStore.getState().setSyntenyRegions(sampleSynteny);
  };

  return (
    <div className="flex flex-col gap-3" ref={containerRef}>
      <div className="flex items-center gap-2 p-3 bg-gray-100 rounded">
        <div className="flex items-center gap-2">
          <label className="text-sm text-gray-600">染色体:</label>
          <select
            value={chromosome}
            onChange={(e) => setViewState({ chromosome: e.target.value, start: 0, end: 10000 })}
            className="px-2 py-1 text-sm border rounded bg-white"
          >
            {Array.from({ length: 22 }, (_, i) => (
              <option key={i + 1} value={`chr${i + 1}`}>
                chr{i + 1}
              </option>
            ))}
            <option value="chrX">chrX</option>
            <option value="chrY">chrY</option>
          </select>
        </div>

        <div className="h-6 w-px bg-gray-300" />

        <div className="flex items-center gap-1">
          <button
            onClick={() => handlePan('left')}
            className="px-2 py-1 text-sm bg-white border rounded hover:bg-gray-50"
          >
            ←
          </button>
          <button
            onClick={handleZoomIn}
            className="px-2 py-1 text-sm bg-white border rounded hover:bg-gray-50"
          >
            +
          </button>
          <button
            onClick={handleZoomOut}
            className="px-2 py-1 text-sm bg-white border rounded hover:bg-gray-50"
          >
            −
          </button>
          <button
            onClick={() => handlePan('right')}
            className="px-2 py-1 text-sm bg-white border rounded hover:bg-gray-50"
          >
            →
          </button>
        </div>

        <div className="h-6 w-px bg-gray-300" />

        <div className="flex items-center gap-2">
          <label className="text-sm text-gray-600">起始:</label>
          <input
            type="number"
            value={start}
            onChange={(e) =>
              setViewState({
                start: parseInt(e.target.value) || 0,
                end: parseInt(e.target.value) || 0 + visibleBases,
              })
            }
            className="w-28 px-2 py-1 text-sm border rounded"
          />
          <label className="text-sm text-gray-600">结束:</label>
          <input
            type="number"
            value={end}
            onChange={(e) =>
              setViewState({
                end: parseInt(e.target.value) || 10000,
              })
            }
            className="w-28 px-2 py-1 text-sm border rounded"
          />
        </div>

        <div className="h-6 w-px bg-gray-300" />

        <button
          onClick={loadSampleData}
          className="px-3 py-1.5 text-sm bg-white border rounded hover:bg-gray-50"
        >
          加载示例数据
        </button>

        <button
          onClick={() => setSelectedRegion(null)}
          className="px-3 py-1.5 text-sm bg-white border rounded hover:bg-gray-50"
        >
          清除选择
        </button>

        <div className="flex-1 text-right text-sm text-gray-600">
          区域: {chromosome}:{start.toLocaleString()} - {end.toLocaleString()} |
          大小: {(end - start).toLocaleString()} bp |
          缩放: {zoom.toFixed(1)}x
        </div>
      </div>

      {selectedRegion && (
        <div className="p-3 bg-blue-50 border border-blue-200 rounded flex items-center justify-between">
          <span className="text-sm text-blue-700">
            已选择区域: {chromosome}:{Math.floor(selectedRegion.start).toLocaleString()} -{' '}
            {Math.floor(selectedRegion.end).toLocaleString()} (
            {Math.floor(selectedRegion.end - selectedRegion.start).toLocaleString()} bp)
          </span>
          <div className="flex gap-2">
            <button className="px-3 py-1 text-sm bg-blue-500 text-white rounded hover:bg-blue-600">
              提取序列
            </button>
            <button className="px-3 py-1 text-sm bg-blue-500 text-white rounded hover:bg-blue-600">
              统计分析
            </button>
          </div>
        </div>
      )}

      <div className="border rounded overflow-hidden bg-white">
        {renderRuler()}
        {tracks.map(renderTrack)}
      </div>

      <div className="flex items-center gap-6 text-xs text-gray-600">
        <div className="flex items-center gap-1">
          <div className="w-3 h-3 bg-blue-500 rounded-sm"></div>
          <span>低覆盖度</span>
        </div>
        <div className="flex items-center gap-1">
          <div className="w-3 h-3 bg-yellow-500 rounded-sm"></div>
          <span>中覆盖度</span>
        </div>
        <div className="flex items-center gap-1">
          <div className="w-3 h-3 bg-red-500 rounded-sm"></div>
          <span>高覆盖度</span>
        </div>
        <div className="flex items-center gap-1">
          <div className="w-3 h-3 bg-gray-400 rounded-full"></div>
          <span>低频变异</span>
        </div>
        <div className="flex items-center gap-1">
          <div className="w-3 h-3 bg-red-500 rounded-full"></div>
          <span>高频变异</span>
        </div>
        <span className="text-gray-400">拖拽选择区域 | 与比对视图同步滚动</span>
      </div>
    </div>
  );
};

export default GenomeBrowser;
