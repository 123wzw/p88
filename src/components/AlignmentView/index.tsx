import React, { useEffect, useRef, useState, useCallback } from 'react';
import { AlignmentWebGLRenderer, ReadSpatialIndex, ReadRenderData } from './webgl';
import { useWorkbenchStore } from '../../store';
import type { BamRecord } from '../../types';

const BASE_COLORS: Record<string, [number, number, number, number]> = {
  A: [0.0, 0.6, 0.0, 1.0],
  T: [0.9, 0.0, 0.0, 1.0],
  G: [0.9, 0.7, 0.0, 1.0],
  C: [0.0, 0.0, 0.9, 1.0],
  N: [0.5, 0.5, 0.5, 1.0],
};

const TILE_SIZE_BASES = 5000;
const PRELOAD_SCREENS = 2;
const MAX_CACHED_TILES = 20;
const MAX_VISIBLE_READS = 50000;

interface Tile {
  tileId: string;
  startBase: number;
  endBase: number;
  readIndices: number[];
  renderData: ReadRenderData[];
  refCount: number;
  lastUsed: number;
}

interface TileCache {
  tiles: Map<string, Tile>;
  lruOrder: string[];
}

interface AlignmentViewProps {
  referenceSequence?: string;
  height?: number;
}

export const AlignmentView: React.FC<AlignmentViewProps> = ({
  referenceSequence = '',
  height = 400,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<AlignmentWebGLRenderer | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const spatialIndexRef = useRef<ReadSpatialIndex>(new ReadSpatialIndex());
  const sortedRecordsRef = useRef<BamRecord[]>([]);
  const tileCacheRef = useRef<TileCache>({ tiles: new Map(), lruOrder: [] });
  const visibleTilesRef = useRef<Set<string>>(new Set());
  const lastUpdateRef = useRef<number>(0);
  const pendingUpdateRef = useRef<number | null>(null);
  const pendingTileLoadRef = useRef<number | null>(null);

  const [viewParams, setViewParams] = useState({
    xOffset: 0,
    baseWidth: 2,
    yScale: 4,
    pixelSize: 1,
    showBases: true,
  });

  const [isDragging, setIsDragging] = useState(false);
  const [lastMousePos, setLastMousePos] = useState({ x: 0, y: 0 });
  const [visibleReadCount, setVisibleReadCount] = useState(0);
  const [tileStats, setTileStats] = useState({ loaded: 0, total: 0 });

  const { bamRecords, selectedRead, setSelectedRead, setScrollPosition } =
    useWorkbenchStore();

  const getReadColor = useCallback((record: BamRecord): [number, number, number, number] => {
    const strand = (record.flag & 16) !== 0 ? -1 : 1;
    if (strand === 1) {
      return [0.2, 0.6, 0.9, 0.8];
    } else {
      return [0.9, 0.4, 0.2, 0.8];
    }
  }, []);

  const findMismatches = useCallback(
    (record: BamRecord, reference: string): Array<[number, number, number, number, number]> => {
      const mismatches: Array<[number, number, number, number, number]> = [];
      const refStart = record.pos - 1;
      const seq = record.seq;

      for (let i = 0; i < seq.length; i++) {
        const refPos = refStart + i;
        if (refPos >= 0 && refPos < reference.length) {
          const refBase = reference[refPos].toUpperCase();
          const readBase = seq[i].toUpperCase();
          if (refBase !== readBase && readBase !== 'N') {
            const color = BASE_COLORS[readBase] || [0.5, 0.5, 0.5, 1.0];
            mismatches.push([refPos, refPos + 1, color[0], color[1], color[2]]);
          }
        }
      }
      return mismatches;
    },
    []
  );

  useEffect(() => {
    if (bamRecords.length === 0) {
      sortedRecordsRef.current = [];
      spatialIndexRef.current = new ReadSpatialIndex();
      tileCacheRef.current = { tiles: new Map(), lruOrder: [] };
      visibleTilesRef.current = new Set();
      return;
    }

    const sorted = [...bamRecords].sort((a, b) => a.pos - b.pos);
    sortedRecordsRef.current = sorted;

    spatialIndexRef.current.build(
      sorted.map((r) => ({ pos: r.pos, seqLength: r.seq.length }))
    );

    tileCacheRef.current = { tiles: new Map(), lruOrder: [] };
    visibleTilesRef.current = new Set();
  }, [bamRecords]);

  const getTileRange = (startBase: number, endBase: number): string[] => {
    const tileIds: string[] = [];
    const startTile = Math.floor(startBase / TILE_SIZE_BASES);
    const endTile = Math.floor(endBase / TILE_SIZE_BASES);
    for (let t = startTile; t <= endTile; t++) {
      tileIds.push(`tile_${t}`);
    }
    return tileIds;
  };

  const buildTile = useCallback(
    (tileId: string, _yScale: number): Tile | null => {
      const sorted = sortedRecordsRef.current;
      if (sorted.length === 0) return null;

      const tileIndex = parseInt(tileId.split('_')[1], 10);
      const startBase = tileIndex * TILE_SIZE_BASES;
      const endBase = startBase + TILE_SIZE_BASES;

      const indices = spatialIndexRef.current.queryRange(startBase, endBase);
      if (indices.length === 0) {
        return {
          tileId,
          startBase,
          endBase,
          readIndices: [],
          renderData: [],
          refCount: 0,
          lastUsed: performance.now(),
        };
      }

      const renderData: ReadRenderData[] = [];
      for (let i = 0; i < indices.length; i++) {
        const idx = indices[i];
        const record = sorted[idx];
        if (!record) continue;

        const color = getReadColor(record);
        const mismatches = referenceSequence ? findMismatches(record, referenceSequence) : [];
        const readEnd = record.pos + record.seq.length - 1;

        renderData.push({
          id: idx,
          y: 0,
          startX: record.pos - 1,
          endX: readEnd,
          strand: (record.flag & 16) !== 0 ? -1 : 1,
          mapq: record.mapq,
          color,
          mismatches,
        });
      }

      return {
        tileId,
        startBase,
        endBase,
        readIndices: indices,
        renderData,
        refCount: 0,
        lastUsed: performance.now(),
      };
    },
    [getReadColor, findMismatches, referenceSequence]
  );

  const releaseTile = useCallback((tileId: string) => {
    const cache = tileCacheRef.current;
    const tile = cache.tiles.get(tileId);
    if (!tile) return;

    tile.refCount--;
    if (tile.refCount <= 0) {
      tile.refCount = 0;
    }
  }, []);

  const evictOldTiles = useCallback(() => {
    const cache = tileCacheRef.current;
    if (cache.tiles.size <= MAX_CACHED_TILES) return;

    const sortedTiles = Array.from(cache.tiles.values())
      .filter((t) => t.refCount === 0)
      .sort((a, b) => a.lastUsed - b.lastUsed);

    const toEvict = sortedTiles.slice(0, sortedTiles.length - MAX_CACHED_TILES + 5);
    for (const tile of toEvict) {
      cache.tiles.delete(tile.tileId);
      const idx = cache.lruOrder.indexOf(tile.tileId);
      if (idx >= 0) cache.lruOrder.splice(idx, 1);
    }
  }, []);

  const getVisibleReadsFromTiles = useCallback(
    (xOffset: number, baseWidth: number, canvasWidth: number, yScale: number): ReadRenderData[] => {
      const sorted = sortedRecordsRef.current;
      if (sorted.length === 0) return [];

      const visibleStart = Math.floor(xOffset);
      const visibleEnd = Math.ceil(xOffset + canvasWidth / baseWidth);
      const preloadBases = PRELOAD_SCREENS * (canvasWidth / baseWidth);
      const preloadStart = Math.max(0, visibleStart - preloadBases);
      const preloadEnd = visibleEnd + preloadBases;

      const neededTileIds = getTileRange(preloadStart, preloadEnd);
      const visibleTileIds = getTileRange(visibleStart, visibleEnd);

      const prevVisible = visibleTilesRef.current;
      for (const tileId of prevVisible) {
        if (!neededTileIds.includes(tileId)) {
          releaseTile(tileId);
        }
      }
      visibleTilesRef.current = new Set(neededTileIds);

      for (const tileId of neededTileIds) {
        if (!tileCacheRef.current.tiles.has(tileId)) {
          const tile = buildTile(tileId, yScale);
          if (tile) {
            tileCacheRef.current.tiles.set(tileId, tile);
            tileCacheRef.current.lruOrder.unshift(tileId);
          }
        }
      }

      evictOldTiles();

      let totalVisibleIndices: number[] = [];
      for (const tileId of visibleTileIds) {
        const tile = tileCacheRef.current.tiles.get(tileId);
        if (tile) {
          totalVisibleIndices = totalVisibleIndices.concat(tile.readIndices);
        }
      }

      const uniqueIndices = Array.from(new Set(totalVisibleIndices)).sort(
        (a, b) => spatialIndexRef.current.getStart(a) - spatialIndexRef.current.getStart(b)
      );

      const limitedIndices = uniqueIndices.length > MAX_VISIBLE_READS
        ? uniqueIndices.slice(0, MAX_VISIBLE_READS)
        : uniqueIndices;

      const reads: ReadRenderData[] = [];
      for (let i = 0; i < limitedIndices.length; i++) {
        const idx = limitedIndices[i];
        const record = sorted[idx];
        if (!record) continue;

        const color = getReadColor(record);
        const mismatches = referenceSequence ? findMismatches(record, referenceSequence) : [];
        const readEnd = record.pos + record.seq.length - 1;

        reads.push({
          id: idx,
          y: i * yScale,
          startX: record.pos - 1,
          endX: readEnd,
          strand: (record.flag & 16) !== 0 ? -1 : 1,
          mapq: record.mapq,
          color,
          mismatches,
        });
      }

      return reads;
    },
    [buildTile, releaseTile, evictOldTiles, getReadColor, findMismatches, referenceSequence]
  );

  const getReferenceBases = useCallback(
    (reference: string, start: number, end: number) => {
      const bases: Array<{ x: number; y: number; color: [number, number, number, number]; base: number }> = [];
      const refStart = Math.max(0, start);
      const refEnd = Math.min(reference.length, end);

      for (let i = refStart; i < refEnd; i++) {
        const base = reference[i].toUpperCase();
        const color = BASE_COLORS[base] || [0.5, 0.5, 0.5, 1.0];
        const baseIndex = ['A', 'T', 'G', 'C', 'N'].indexOf(base);
        bases.push({
          x: i,
          y: -viewParams.yScale * 1.5,
          color,
          base: baseIndex >= 0 ? baseIndex : 4,
        });
      }
      return bases;
    },
    [viewParams.yScale]
  );

  const scheduleTileStatsUpdate = useCallback(() => {
    if (pendingTileLoadRef.current !== null) return;
    pendingTileLoadRef.current = requestAnimationFrame(() => {
      pendingTileLoadRef.current = null;
      const cache = tileCacheRef.current;
      setTileStats({
        loaded: cache.tiles.size,
        total: visibleTilesRef.current.size,
      });
    });
  }, []);

  const updateViewport = useCallback(() => {
    if (!rendererRef.current || !canvasRef.current) return;

    const canvasWidth = canvasRef.current.clientWidth;
    const readData = getVisibleReadsFromTiles(
      viewParams.xOffset,
      viewParams.baseWidth,
      canvasWidth,
      viewParams.yScale
    );
    const visibleStart = Math.floor(viewParams.xOffset);
    const visibleEnd = Math.ceil(viewParams.xOffset + canvasWidth / viewParams.baseWidth);
    const refBases = getReferenceBases(referenceSequence, visibleStart, visibleEnd);

    rendererRef.current.updateReads(readData, viewParams.yScale);
    rendererRef.current.updateReferenceBases(refBases);

    const basesPerPixel = 1 / Math.max(1, viewParams.baseWidth);
    rendererRef.current.render({
      xOffset: viewParams.xOffset,
      baseWidth: viewParams.baseWidth,
      yScale: viewParams.yScale,
      pixelSize: viewParams.pixelSize,
      basesPerPixel,
      showBases: viewParams.showBases,
      referenceY: -viewParams.yScale * 1.5,
    });

    setVisibleReadCount(readData.length);
    scheduleTileStatsUpdate();
  }, [viewParams, referenceSequence, getVisibleReadsFromTiles, getReferenceBases, scheduleTileStatsUpdate]);

  const scheduleUpdate = useCallback(() => {
    const now = performance.now();
    const elapsed = now - lastUpdateRef.current;

    if (elapsed > 16) {
      lastUpdateRef.current = now;
      updateViewport();
    } else {
      if (pendingUpdateRef.current !== null) {
        cancelAnimationFrame(pendingUpdateRef.current);
      }
      pendingUpdateRef.current = requestAnimationFrame(() => {
        pendingUpdateRef.current = null;
        lastUpdateRef.current = performance.now();
        updateViewport();
      });
    }
  }, [updateViewport]);

  useEffect(() => {
    if (!canvasRef.current) return;

    const renderer = new AlignmentWebGLRenderer(canvasRef.current);
    rendererRef.current = renderer;

    const handleResize = () => {
      if (containerRef.current && rendererRef.current) {
        const rect = containerRef.current.getBoundingClientRect();
        rendererRef.current.setSize(rect.width, rect.height);
        scheduleUpdate();
      }
    };

    handleResize();
    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
      if (pendingUpdateRef.current !== null) {
        cancelAnimationFrame(pendingUpdateRef.current);
      }
      if (pendingTileLoadRef.current !== null) {
        cancelAnimationFrame(pendingTileLoadRef.current);
      }
      renderer.destroy();
    };
  }, []);

  useEffect(() => {
    scheduleUpdate();
  }, [updateViewport]);

  const handleMouseDown = (e: React.MouseEvent) => {
    setIsDragging(true);
    setLastMousePos({ x: e.clientX, y: e.clientY });
  };

  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    if (!isDragging) return;

    const deltaX = lastMousePos.x - e.clientX;

    setViewParams((prev) => ({
      ...prev,
      xOffset: Math.max(0, prev.xOffset + deltaX / prev.baseWidth),
    }));

    setScrollPosition('alignment', viewParams.xOffset);
    setLastMousePos({ x: e.clientX, y: e.clientY });
  }, [isDragging, lastMousePos, viewParams.xOffset, setScrollPosition]);

  const handleMouseUp = () => {
    setIsDragging(false);
  };

  const handleWheel = useCallback((e: React.WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaY > 0 ? 0.8 : 1.25;

    setViewParams((prev) => {
      const newBaseWidth = Math.max(0.5, Math.min(20, prev.baseWidth * delta));
      const mouseX = e.clientX - (canvasRef.current?.getBoundingClientRect().left || 0);
      const mouseGenomePos = prev.xOffset + mouseX / prev.baseWidth;
      const newXOffset = mouseGenomePos - mouseX / newBaseWidth;

      return {
        ...prev,
        baseWidth: newBaseWidth,
        xOffset: Math.max(0, newXOffset),
      };
    });
  }, []);

  const handleClick = (e: React.MouseEvent) => {
    if (!canvasRef.current) return;

    const rect = canvasRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const genomePos = viewParams.xOffset + x / viewParams.baseWidth;
    const visibleReads = getVisibleReadsFromTiles(
      viewParams.xOffset,
      viewParams.baseWidth,
      canvasRef.current.clientWidth,
      viewParams.yScale
    );
    const readIndex = Math.floor(y / viewParams.yScale);

    if (readIndex >= 0 && readIndex < visibleReads.length) {
      const renderData = visibleReads[readIndex];
      const sorted = sortedRecordsRef.current;
      const record = sorted[renderData.id];

      if (record) {
        const readEnd = record.pos + record.seq.length - 1;
        if (genomePos >= record.pos - 1 && genomePos <= readEnd) {
          setSelectedRead(record);
        }
      }
    }
  };

  const handleZoomIn = () => {
    setViewParams((prev) => ({
      ...prev,
      baseWidth: Math.min(20, prev.baseWidth * 1.25),
    }));
  };

  const handleZoomOut = () => {
    setViewParams((prev) => ({
      ...prev,
      baseWidth: Math.max(0.5, prev.baseWidth * 0.8),
    }));
  };

  const handleReset = () => {
    setViewParams({
      xOffset: 0,
      baseWidth: 2,
      yScale: 4,
      pixelSize: 1,
      showBases: true,
    });
  };

  const toggleBases = () => {
    setViewParams((prev) => ({ ...prev, showBases: !prev.showBases }));
  };

  const clearCache = () => {
    tileCacheRef.current = { tiles: new Map(), lruOrder: [] };
    visibleTilesRef.current = new Set();
    scheduleUpdate();
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2 p-2 bg-gray-100 rounded">
        <button
          onClick={handleZoomIn}
          className="px-3 py-1 text-sm bg-white border rounded hover:bg-gray-50"
        >
          放大 +
        </button>
        <button
          onClick={handleZoomOut}
          className="px-3 py-1 text-sm bg-white border rounded hover:bg-gray-50"
        >
          缩小 -
        </button>
        <button
          onClick={handleReset}
          className="px-3 py-1 text-sm bg-white border rounded hover:bg-gray-50"
        >
          重置
        </button>
        <button
          onClick={toggleBases}
          className="px-3 py-1 text-sm bg-white border rounded hover:bg-gray-50"
        >
          {viewParams.showBases ? '隐藏碱基' : '显示碱基'}
        </button>
        <button
          onClick={clearCache}
          className="px-3 py-1 text-sm bg-white border rounded hover:bg-gray-50"
        >
          清除缓存
        </button>
        <div className="flex-1 text-sm text-gray-600">
          位置: {Math.floor(viewParams.xOffset).toLocaleString()} - {Math.floor(viewParams.xOffset + 1000 / viewParams.baseWidth).toLocaleString()} |
          缩放: {(viewParams.baseWidth * 50).toFixed(0)}% |
          可见 reads: {visibleReadCount.toLocaleString()}/{sortedRecordsRef.current.length.toLocaleString()} |
          瓦片: {tileStats.loaded}/{tileStats.total} (预加载上下{PRELOAD_SCREENS}屏)
        </div>
      </div>

      <div
        ref={containerRef}
        style={{ height }}
        className="relative border rounded overflow-hidden bg-white cursor-grab active:cursor-grabbing"
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        onWheel={handleWheel}
        onClick={handleClick}
      >
        <canvas ref={canvasRef} className="w-full h-full" />

        {selectedRead && (
          <div className="absolute top-2 right-2 p-3 bg-white border rounded shadow-lg max-w-xs">
            <h4 className="font-bold text-sm mb-2">选中的 Read</h4>
            <div className="text-xs space-y-1">
              <p><span className="text-gray-500">名称:</span> {selectedRead.qname}</p>
              <p><span className="text-gray-500">位置:</span> {selectedRead.rname}:{selectedRead.pos}</p>
              <p><span className="text-gray-500">质量:</span> {selectedRead.mapq}</p>
              <p><span className="text-gray-500">长度:</span> {selectedRead.seq.length}bp</p>
              <p><span className="text-gray-500">链:</span> {(selectedRead.flag & 16) !== 0 ? '反向' : '正向'}</p>
              <p><span className="text-gray-500">CIGAR:</span> {selectedRead.cigar}</p>
            </div>
          </div>
        )}
      </div>

      <div className="flex items-center gap-4 text-xs text-gray-600">
        <div className="flex items-center gap-1">
          <div className="w-4 h-2 bg-blue-400 rounded"></div>
          <span>正向链</span>
        </div>
        <div className="flex items-center gap-1">
          <div className="w-4 h-2 bg-orange-400 rounded"></div>
          <span>反向链</span>
        </div>
        <div className="flex items-center gap-1">
          <div className="w-3 h-3 bg-green-500 rounded-sm"></div>
          <span>A</span>
        </div>
        <div className="flex items-center gap-1">
          <div className="w-3 h-3 bg-red-500 rounded-sm"></div>
          <span>T</span>
        </div>
        <div className="flex items-center gap-1">
          <div className="w-3 h-3 bg-yellow-500 rounded-sm"></div>
          <span>G</span>
        </div>
        <div className="flex items-center gap-1">
          <div className="w-3 h-3 bg-blue-700 rounded-sm"></div>
          <span>C</span>
        </div>
        <span className="text-gray-400 ml-auto">
          瓦片大小: {TILE_SIZE_BASES.toLocaleString()}bp | 缓存上限: {MAX_CACHED_TILES} 片
        </span>
      </div>
    </div>
  );
};

export default AlignmentView;
