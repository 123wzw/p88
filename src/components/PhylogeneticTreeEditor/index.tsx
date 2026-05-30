import React, { useState, useRef, useCallback, useMemo, useEffect } from 'react';
import { useWorkbenchStore } from '../../store';
import type { PhylogeneticTree } from '../../types';
import { parseNewick, exportSvg, downloadFile } from '../../utils/tauri';

type LayoutType = 'rectangular' | 'radial';

const SVG_THRESHOLD = 1000;

interface DraggedNode {
  nodeId: number;
  startX: number;
  startY: number;
  originalX: number;
  originalY: number;
}

const PhylogeneticTreeEditor: React.FC<{ width?: number; height?: number }> = ({
  width = 800,
  height = 600,
}) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { phylogeneticTree, selectedNode, setSelectedNode, setTree } = useWorkbenchStore();

  const [layout, setLayout] = useState<LayoutType>('rectangular');
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [showBootstrap, setShowBootstrap] = useState(true);
  const [bootstrapThreshold, setBootstrapThreshold] = useState(0.7);
  const [draggedNode, setDraggedNode] = useState<DraggedNode | null>(null);
  const [isPanning, setIsPanning] = useState(false);
  const [panStart, setPanStart] = useState({ x: 0, y: 0 });
  const [newickInput, setNewickInput] = useState('');
  const [showNewickInput, setShowNewickInput] = useState(false);
  const [hoveredNode, setHoveredNode] = useState<number | null>(null);

  const useCanvas = (phylogeneticTree?.nodes.length ?? 0) > SVG_THRESHOLD;

  const getLeafNodes = useCallback((tree: PhylogeneticTree): number[] => {
    return tree.nodes.filter((n) => n.children.length === 0).map((n) => n.id);
  }, []);

  const computeRectangularLayout = useCallback(
    (tree: PhylogeneticTree, w: number, h: number): Map<number, { x: number; y: number }> => {
      const positions = new Map<number, { x: number; y: number }>();
      if (!tree.nodes.length) return positions;

      const leafNodes = getLeafNodes(tree);
      const leafCount = leafNodes.length;
      const leafSpacing = h / (leafCount + 1);
      const maxBranchLength = Math.max(...tree.nodes.map((n) => n.branch_length || 0), 1);
      const xScale = (w - 150) / maxBranchLength;

      const leafPositions = new Map<number, number>();
      leafNodes.forEach((id, index) => {
        leafPositions.set(id, (index + 1) * leafSpacing);
      });

      const computeY = (nodeId: number): number => {
        const node = tree.nodes[nodeId];
        if (node.children.length === 0) {
          return leafPositions.get(nodeId) || h / 2;
        }
        const childYs = node.children.map(computeY);
        return childYs.reduce((a, b) => a + b, 0) / childYs.length;
      };

      const computeX = (nodeId: number): number => {
        const node = tree.nodes[nodeId];
        if (node.parent === null || node.parent === undefined) return 50;
        const parentX = computeX(node.parent);
        const branchLen = node.branch_length || 0;
        return parentX + branchLen * xScale;
      };

      tree.nodes.forEach((node) => {
        positions.set(node.id, { x: computeX(node.id), y: computeY(node.id) });
      });

      return positions;
    },
    [getLeafNodes]
  );

  const computeRadialLayout = useCallback(
    (tree: PhylogeneticTree, w: number, h: number): Map<number, { x: number; y: number }> => {
      const positions = new Map<number, { x: number; y: number }>();
      if (!tree.nodes.length) return positions;

      const centerX = w / 2;
      const centerY = h / 2;
      const maxRadius = Math.min(w, h) / 2 - 80;

      const leafNodes = getLeafNodes(tree);
      const leafCount = leafNodes.length;
      const maxBranchLength = Math.max(...tree.nodes.map((n) => n.branch_length || 0), 1);
      const radiusScale = maxRadius / maxBranchLength;

      const leafAngles = new Map<number, number>();
      leafNodes.forEach((id, index) => {
        const angle = (index / leafCount) * Math.PI * 2 - Math.PI / 2;
        leafAngles.set(id, angle);
      });

      const computeAngle = (nodeId: number): number => {
        const node = tree.nodes[nodeId];
        if (node.children.length === 0) {
          return leafAngles.get(nodeId) || 0;
        }
        const childAngles = node.children.map(computeAngle);
        const minAngle = Math.min(...childAngles);
        const maxAngle = Math.max(...childAngles);
        let avgAngle = (minAngle + maxAngle) / 2;
        if (maxAngle - minAngle > Math.PI) {
          avgAngle += Math.PI;
        }
        return avgAngle;
      };

      const computeRadius = (nodeId: number): number => {
        const node = tree.nodes[nodeId];
        if (node.parent === null || node.parent === undefined) return 0;
        const parentRadius = computeRadius(node.parent);
        const branchLen = node.branch_length || 0;
        return parentRadius + branchLen * radiusScale;
      };

      tree.nodes.forEach((node) => {
        const angle = computeAngle(node.id);
        const radius = computeRadius(node.id);
        positions.set(node.id, {
          x: centerX + Math.cos(angle) * radius,
          y: centerY + Math.sin(angle) * radius,
        });
      });

      return positions;
    },
    [getLeafNodes]
  );

  const positions = useMemo(() => {
    if (!phylogeneticTree) return new Map();
    const layoutWidth = (width - 100) / scale;
    const layoutHeight = (height - 100) / scale;

    return layout === 'rectangular'
      ? computeRectangularLayout(phylogeneticTree, layoutWidth, layoutHeight)
      : computeRadialLayout(phylogeneticTree, layoutWidth, layoutHeight);
  }, [phylogeneticTree, layout, width, height, scale, computeRectangularLayout, computeRadialLayout]);

  useEffect(() => {
    if (!useCanvas || !canvasRef.current || !phylogeneticTree) return;

    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.clearRect(0, 0, width, height);

    ctx.save();
    ctx.translate(offset.x + 50, offset.y + 50);
    ctx.scale(scale, scale);

    const showLabels = scale > 0.5;
    const showBootstrapLabels = showLabels && showBootstrap;
    const nodeRadius = scale > 0.3 ? 4 : 2;

    ctx.strokeStyle = '#666';
    ctx.lineWidth = 1.5 / scale;

    for (const node of phylogeneticTree.nodes) {
      if (node.parent === null || node.parent === undefined) continue;
      const parentPos = positions.get(node.parent);
      const childPos = positions.get(node.id);
      if (!parentPos || !childPos) continue;

      if (layout === 'rectangular') {
        ctx.beginPath();
        ctx.moveTo(parentPos.x, parentPos.y);
        ctx.lineTo(childPos.x, parentPos.y);
        ctx.lineTo(childPos.x, childPos.y);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.moveTo(parentPos.x, parentPos.y);
        ctx.lineTo(childPos.x, childPos.y);
        ctx.stroke();
      }
    }

    for (const node of phylogeneticTree.nodes) {
      const pos = positions.get(node.id);
      if (!pos) continue;

      const isLeaf = node.children.length === 0;
      const isSelected = selectedNode === node.id;
      const isHovered = hoveredNode === node.id;

      ctx.beginPath();
      if (isLeaf) {
        ctx.rect(pos.x - 4, pos.y - 4, 8, 8);
        ctx.fillStyle = isSelected ? '#ff6b6b' : isHovered ? '#7eddd6' : '#4ecdc4';
      } else {
        ctx.arc(pos.x, pos.y, isSelected ? 6 : nodeRadius, 0, Math.PI * 2);
        ctx.fillStyle = isSelected ? '#ff6b6b' : '#ffd93d';
      }
      ctx.fill();
      if (isSelected || isHovered) {
        ctx.strokeStyle = isSelected ? '#c92a2a' : '#1a936f';
        ctx.lineWidth = (isSelected ? 2 : 1) / scale;
        ctx.stroke();
      }

      if (showLabels && isLeaf && node.name) {
        ctx.fillStyle = '#333';
        ctx.font = `${11 / scale}px sans-serif`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(node.name, pos.x + 10, pos.y);
      }

      if (showBootstrapLabels && !isLeaf && node.bootstrap !== null && node.bootstrap !== undefined && node.bootstrap >= bootstrapThreshold) {
        const label = (node.bootstrap * 100).toFixed(0);
        ctx.fillStyle = 'white';
        ctx.strokeStyle = '#999';
        ctx.lineWidth = 1 / scale;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y - 12, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#333';
        ctx.font = `${8 / scale}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, pos.x, pos.y - 12);
      }
    }

    ctx.restore();
  }, [phylogeneticTree, positions, layout, scale, offset, selectedNode, hoveredNode, showBootstrap, bootstrapThreshold, useCanvas, width, height]);

  const handleCanvasClick = (e: React.MouseEvent) => {
    if (!useCanvas || !canvasRef.current || !phylogeneticTree) return;

    const rect = canvasRef.current.getBoundingClientRect();
    const x = (e.clientX - rect.left - offset.x - 50) / scale;
    const y = (e.clientY - rect.top - offset.y - 50) / scale;

    let closestNode: number | null = null;
    let closestDist = 15 / scale;

    for (const node of phylogeneticTree.nodes) {
      const pos = positions.get(node.id);
      if (!pos) continue;
      const dist = Math.sqrt((pos.x - x) ** 2 + (pos.y - y) ** 2);
      if (dist < closestDist) {
        closestDist = dist;
        closestNode = node.id;
      }
    }

    if (closestNode !== null) {
      setSelectedNode(closestNode);
    }
  };

  const handleCanvasMouseMove = (e: React.MouseEvent) => {
    if (!useCanvas || !canvasRef.current || !phylogeneticTree) return;

    const rect = canvasRef.current.getBoundingClientRect();
    const x = (e.clientX - rect.left - offset.x - 50) / scale;
    const y = (e.clientY - rect.top - offset.y - 50) / scale;

    let closestNode: number | null = null;
    let closestDist = 15 / scale;

    for (const node of phylogeneticTree.nodes) {
      const pos = positions.get(node.id);
      if (!pos) continue;
      const dist = Math.sqrt((pos.x - x) ** 2 + (pos.y - y) ** 2);
      if (dist < closestDist) {
        closestDist = dist;
        closestNode = node.id;
      }
    }

    setHoveredNode(closestNode);

    if (draggedNode && closestNode !== null) {
      const pos = positions.get(draggedNode.nodeId);
      if (!pos) return;

      setTree({
        ...phylogeneticTree,
        nodes: phylogeneticTree.nodes.map((n) =>
          n.id === draggedNode.nodeId
            ? { ...n, x: pos.x + (x - draggedNode.originalX), y: pos.y + (y - draggedNode.originalY) }
            : n
        ),
      });
    }
  };

  const handleCanvasMouseDown = (e: React.MouseEvent) => {
    if (!useCanvas || !phylogeneticTree) return;

    const rect = canvasRef.current!.getBoundingClientRect();
    const x = (e.clientX - rect.left - offset.x - 50) / scale;
    const y = (e.clientY - rect.top - offset.y - 50) / scale;

    let closestNode: number | null = null;
    let closestDist = 15 / scale;

    for (const node of phylogeneticTree.nodes) {
      const pos = positions.get(node.id);
      if (!pos) continue;
      const dist = Math.sqrt((pos.x - x) ** 2 + (pos.y - y) ** 2);
      if (dist < closestDist) {
        closestDist = dist;
        closestNode = node.id;
      }
    }

    if (closestNode !== null) {
      const pos = positions.get(closestNode)!;
      setDraggedNode({
        nodeId: closestNode,
        startX: e.clientX,
        startY: e.clientY,
        originalX: pos.x,
        originalY: pos.y,
      });
      setSelectedNode(closestNode);
    } else {
      setIsPanning(true);
      setPanStart({ x: e.clientX, y: e.clientY });
    }
  };

  const handleParseNewick = async () => {
    if (!newickInput.trim()) return;
    try {
      const tree = await parseNewick(newickInput.trim());
      setTree(tree);
      setShowNewickInput(false);
      setNewickInput('');
    } catch (e) {
      console.error('Failed to parse Newick:', e);
    }
  };

  const handleExportSvg = async () => {
    if (!phylogeneticTree) return;
    try {
      const svgContent = await exportSvg(phylogeneticTree, width, height, layout);
      downloadFile(svgContent, 'phylogenetic_tree.svg', 'image/svg+xml');
    } catch (e) {
      console.error('Failed to export SVG:', e);
    }
  };

  const handleSvgNodeMouseDown = (e: React.MouseEvent, nodeId: number) => {
    e.stopPropagation();
    const pos = positions.get(nodeId);
    if (!pos) return;

    setDraggedNode({
      nodeId,
      startX: e.clientX,
      startY: e.clientY,
      originalX: pos.x,
      originalY: pos.y,
    });
    setSelectedNode(nodeId);
  };

  const handleSvgMouseMove = (e: React.MouseEvent) => {
    if (draggedNode) {
      const dx = (e.clientX - draggedNode.startX) / scale;
      const dy = (e.clientY - draggedNode.startY) / scale;

      setTree({
        ...phylogeneticTree!,
        nodes: phylogeneticTree!.nodes.map((n) =>
          n.id === draggedNode.nodeId
            ? { ...n, x: draggedNode.originalX + dx, y: draggedNode.originalY + dy }
            : n
        ),
      });
    } else if (isPanning) {
      const dx = e.clientX - panStart.x;
      const dy = e.clientY - panStart.y;
      setOffset((prev) => ({ x: prev.x + dx, y: prev.y + dy }));
      setPanStart({ x: e.clientX, y: e.clientY });
    }
  };

  const handleMouseUp = () => {
    setDraggedNode(null);
    setIsPanning(false);
  };

  const handleSvgCanvasMouseDown = (e: React.MouseEvent) => {
    if (e.button === 0 && !draggedNode) {
      setIsPanning(true);
      setPanStart({ x: e.clientX, y: e.clientY });
    }
  };

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaY > 0 ? 0.9 : 1.1;
    setScale((prev) => Math.max(0.1, Math.min(5, prev * delta)));
  };

  const renderSvgRectangularEdges = () => {
    if (!phylogeneticTree) return null;

    return phylogeneticTree.nodes.map((node) => {
      if (node.parent === null || node.parent === undefined) return null;
      const parentPos = positions.get(node.parent);
      const childPos = positions.get(node.id);
      if (!parentPos || !childPos) return null;

      return (
        <g key={`edge-${node.id}`}>
          <line
            x1={parentPos.x}
            y1={parentPos.y}
            x2={childPos.x}
            y2={parentPos.y}
            stroke="#666"
            strokeWidth={1.5}
          />
          <line
            x1={childPos.x}
            y1={parentPos.y}
            x2={childPos.x}
            y2={childPos.y}
            stroke="#666"
            strokeWidth={1.5}
          />
        </g>
      );
    });
  };

  const renderSvgRadialEdges = () => {
    if (!phylogeneticTree) return null;

    return phylogeneticTree.nodes.map((node) => {
      if (node.parent === null || node.parent === undefined) return null;
      const parentPos = positions.get(node.parent);
      const childPos = positions.get(node.id);
      if (!parentPos || !childPos) return null;

      return (
        <g key={`edge-${node.id}`}>
          <line
            x1={parentPos.x}
            y1={parentPos.y}
            x2={childPos.x}
            y2={childPos.y}
            stroke="#666"
            strokeWidth={1.5}
          />
        </g>
      );
    });
  };

  const renderSvgNodes = () => {
    if (!phylogeneticTree) return null;

    return phylogeneticTree.nodes.map((node) => {
      const pos = positions.get(node.id);
      if (!pos) return null;

      const isLeaf = node.children.length === 0;
      const isSelected = selectedNode === node.id;
      const showBootstrapLabel =
        showBootstrap &&
        node.bootstrap !== null &&
        node.bootstrap !== undefined &&
        node.bootstrap >= bootstrapThreshold &&
        !isLeaf;

      return (
        <g
          key={`node-${node.id}`}
          transform={`translate(${pos.x}, ${pos.y})`}
          onMouseDown={(e) => handleSvgNodeMouseDown(e, node.id)}
          style={{ cursor: 'move' }}
        >
          {isLeaf ? (
            <rect
              x={-4}
              y={-4}
              width={8}
              height={8}
              fill={isSelected ? '#ff6b6b' : '#4ecdc4'}
              stroke={isSelected ? '#c92a2a' : '#1a936f'}
              strokeWidth={isSelected ? 2 : 1}
            />
          ) : (
            <circle
              r={isSelected ? 6 : 4}
              fill={isSelected ? '#ff6b6b' : '#ffd93d'}
              stroke={isSelected ? '#c92a2a' : '#f0a500'}
              strokeWidth={isSelected ? 2 : 1}
            />
          )}

          {isLeaf && node.name && (
            <text
              x={10}
              y={4}
              fontSize={11}
              fill="#333"
              style={{ userSelect: 'none' }}
            >
              {node.name}
            </text>
          )}

          {showBootstrapLabel && (
            <g>
              <circle
                r={8}
                cx={0}
                cy={-12}
                fill="white"
                stroke="#999"
                strokeWidth={1}
              />
              <text
                x={0}
                y={-9}
                fontSize={8}
                textAnchor="middle"
                fill="#333"
                style={{ userSelect: 'none' }}
              >
                {(node.bootstrap! * 100).toFixed(0)}
              </text>
            </g>
          )}

          {isSelected && (
            <text
              x={isLeaf ? 10 : 0}
              y={isLeaf ? 20 : -24}
              fontSize={9}
              textAnchor={isLeaf ? 'start' : 'middle'}
              fill="#666"
              style={{ userSelect: 'none' }}
            >
              {node.branch_length !== null && node.branch_length !== undefined
                ? `长度: ${node.branch_length.toFixed(4)}`
                : ''}
            </text>
          )}
        </g>
      );
    });
  };

  const loadSampleTree = () => {
    const sampleNewick =
      '(Human:0.1,Chimp:0.15,(Gorilla:0.2,Orangutan:0.25)95:0.3)100:0.05;';
    setNewickInput(sampleNewick);
  };

  const renderCanvas = () => (
    <canvas
      ref={canvasRef}
      width={width}
      height={height}
      style={{ width: '100%', height: '100%', cursor: isPanning ? 'grabbing' : draggedNode ? 'move' : 'grab' }}
      onMouseDown={handleCanvasMouseDown}
      onMouseMove={handleCanvasMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
      onWheel={handleWheel}
      onClick={handleCanvasClick}
    />
  );

  const renderSvg = () => (
    <svg
      ref={svgRef}
      width="100%"
      height="100%"
      style={{ cursor: isPanning ? 'grabbing' : draggedNode ? 'move' : 'grab' }}
      onMouseDown={handleSvgCanvasMouseDown}
      onMouseMove={handleSvgMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
      onWheel={handleWheel}
    >
      <g
        transform={`translate(${offset.x + 50}, ${offset.y + 50}) scale(${scale})`}
      >
        {layout === 'rectangular' ? renderSvgRectangularEdges() : renderSvgRadialEdges()}
        {renderSvgNodes()}
      </g>
    </svg>
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2 p-3 bg-gray-100 rounded">
        <div className="flex gap-2">
          <button
            onClick={() => setLayout('rectangular')}
            className={`px-3 py-1.5 text-sm rounded border ${
              layout === 'rectangular'
                ? 'bg-blue-500 text-white border-blue-500'
                : 'bg-white border-gray-300 hover:bg-gray-50'
            }`}
          >
            矩形布局
          </button>
          <button
            onClick={() => setLayout('radial')}
            className={`px-3 py-1.5 text-sm rounded border ${
              layout === 'radial'
                ? 'bg-blue-500 text-white border-blue-500'
                : 'bg-white border-gray-300 hover:bg-gray-50'
            }`}
          >
            径向布局
          </button>
        </div>

        <div className="h-6 w-px bg-gray-300" />

        <button
          onClick={() => setShowNewickInput(true)}
          className="px-3 py-1.5 text-sm bg-white border rounded hover:bg-gray-50"
        >
          导入 Newick
        </button>
        <button
          onClick={handleExportSvg}
          disabled={!phylogeneticTree}
          className="px-3 py-1.5 text-sm bg-white border rounded hover:bg-gray-50 disabled:opacity-50"
        >
          导出 SVG
        </button>
        <button
          onClick={loadSampleTree}
          className="px-3 py-1.5 text-sm bg-white border rounded hover:bg-gray-50"
        >
          加载示例
        </button>

        <div className="h-6 w-px bg-gray-300" />

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={showBootstrap}
            onChange={(e) => setShowBootstrap(e.target.checked)}
          />
          Bootstrap 值
        </label>

        {showBootstrap && (
          <div className="flex items-center gap-2 text-sm">
            <span>阈值:</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={bootstrapThreshold}
              onChange={(e) => setBootstrapThreshold(parseFloat(e.target.value))}
              className="w-24"
            />
            <span>{(bootstrapThreshold * 100).toFixed(0)}%</span>
          </div>
        )}

        <div className="flex-1 text-right text-sm text-gray-600">
          缩放: {(scale * 100).toFixed(0)}% |
          节点数: {phylogeneticTree?.nodes.length || 0} |
          叶节点: {phylogeneticTree?.leaf_count || 0} |
          渲染: {useCanvas ? 'Canvas2D' : 'SVG'}
        </div>
      </div>

      {showNewickInput && (
        <div className="p-4 bg-white border rounded shadow-lg">
          <h3 className="font-bold mb-2">输入 Newick 格式</h3>
          <textarea
            value={newickInput}
            onChange={(e) => setNewickInput(e.target.value)}
            placeholder="例如: (A:0.1,B:0.2,(C:0.3,D:0.4)0.8:0.1);"
            className="w-full h-24 p-2 border rounded font-mono text-sm"
          />
          <div className="flex gap-2 mt-2">
            <button
              onClick={handleParseNewick}
              className="px-4 py-2 bg-blue-500 text-white rounded hover:bg-blue-600"
            >
              解析
            </button>
            <button
              onClick={() => {
                setShowNewickInput(false);
                setNewickInput('');
              }}
              className="px-4 py-2 bg-gray-200 rounded hover:bg-gray-300"
            >
              取消
            </button>
          </div>
        </div>
      )}

      <div
        className="relative border rounded overflow-hidden bg-white"
        style={{ height }}
      >
        {useCanvas ? renderCanvas() : renderSvg()}

        {!phylogeneticTree && (
          <div className="absolute inset-0 flex items-center justify-center text-gray-500">
            <div className="text-center">
              <p className="text-lg mb-2">暂无系统发育树数据</p>
              <p className="text-sm">点击"导入 Newick"或"加载示例"开始</p>
            </div>
          </div>
        )}

        {selectedNode !== null && phylogeneticTree && (
          <div className="absolute bottom-4 right-4 p-3 bg-white border rounded shadow-lg text-sm">
            <h4 className="font-bold mb-2">选中节点</h4>
            <p><span className="text-gray-500">ID:</span> {selectedNode}</p>
            <p>
              <span className="text-gray-500">名称:</span>{' '}
              {phylogeneticTree.nodes[selectedNode]?.name || '(内部节点)'}
            </p>
            <p>
              <span className="text-gray-500">分支长度:</span>{' '}
              {phylogeneticTree.nodes[selectedNode]?.branch_length?.toFixed(4) || 'N/A'}
            </p>
            {phylogeneticTree.nodes[selectedNode]?.bootstrap !== null &&
              phylogeneticTree.nodes[selectedNode]?.bootstrap !== undefined && (
                <p>
                  <span className="text-gray-500">Bootstrap:</span>{' '}
                  {(phylogeneticTree.nodes[selectedNode].bootstrap! * 100).toFixed(1)}%
                </p>
              )}
            <p>
              <span className="text-gray-500">子节点:</span>{' '}
              {phylogeneticTree.nodes[selectedNode]?.children.length || 0}
            </p>
          </div>
        )}
      </div>

      <div className="flex items-center gap-6 text-xs text-gray-600">
        <div className="flex items-center gap-1">
          <div className="w-3 h-3 bg-teal-400 border border-teal-600 rounded-sm"></div>
          <span>叶节点</span>
        </div>
        <div className="flex items-center gap-1">
          <div className="w-3 h-3 bg-yellow-400 border border-yellow-600 rounded-full"></div>
          <span>内部节点</span>
        </div>
        <div className="flex items-center gap-1">
          <div className="w-3 h-3 bg-red-400 border border-red-600 rounded-full"></div>
          <span>选中节点</span>
        </div>
        <div className="flex items-center gap-1">
          <div className="w-6 h-4 bg-white border rounded-full flex items-center justify-center">
            <span className="text-[8px]">95</span>
          </div>
          <span>Bootstrap 值</span>
        </div>
        {useCanvas && (
          <span className="text-amber-600">节点数 &gt; {SVG_THRESHOLD}，已自动切换至 Canvas2D 渲染</span>
        )}
        <span className="text-gray-400">拖拽节点调整位置 | 滚轮缩放 | 空白处拖拽平移</span>
      </div>
    </div>
  );
};

export default PhylogeneticTreeEditor;
