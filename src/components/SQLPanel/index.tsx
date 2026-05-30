import React, { useState, useCallback, useEffect } from 'react';
import { queryDuckDBSharded, getDuckDBRowCount, downloadFile } from '../../utils/tauri';
import { queryCache, shardedQueryWithCache } from '../../utils/queryCache';

const DEFAULT_PAGE_SIZE = 1000;
const SHARD_SIZE = 1000;
const MAX_SHARDS_PER_QUERY = 50;

const SQLPanel: React.FC = () => {
  const [query, setQuery] = useState<string>('SELECT * FROM alignment_stats LIMIT 100;');
  const [results, setResults] = useState<Array<Record<string, any>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [queryHistory, setQueryHistory] = useState<string[]>([]);
  const [showHistory, setShowHistory] = useState(false);

  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [totalRows, setTotalRows] = useState(0);
  const [estimatedTotal, setEstimatedTotal] = useState<number | null>(null);
  const [fromCache, setFromCache] = useState(false);
  const [isTruncated, setIsTruncated] = useState(false);
  const [oomFallback, setOomFallback] = useState(false);
  const [cacheStats, setCacheStats] = useState({ shards: 0, queries: 0, rows: 0 });

  const sampleQueries = [
    {
      label: '查看比对统计',
      query: 'SELECT * FROM alignment_stats LIMIT 100;',
    },
    {
      label: '高覆盖度区域',
      query:
        "SELECT chromosome, position, depth FROM coverage WHERE depth > (SELECT AVG(depth) * 2 FROM coverage) ORDER BY depth DESC;",
    },
    {
      label: '高频变异',
      query:
        "SELECT chromosome, position, reference_base, variant_base, frequency, total_depth FROM variants WHERE frequency > 0.5 ORDER BY frequency DESC;",
    },
    {
      label: '按染色体统计变异数',
      query:
        "SELECT chromosome, COUNT(*) as variant_count FROM variants GROUP BY chromosome ORDER BY variant_count DESC;",
    },
    {
      label: '计算平均覆盖度',
      query:
        "SELECT chromosome, AVG(depth) as avg_coverage, MIN(depth) as min_coverage, MAX(depth) as max_coverage FROM coverage GROUP BY chromosome;",
    },
    {
      label: '查找低覆盖度区域',
      query:
        "SELECT chromosome, position, depth FROM coverage WHERE depth < 10 ORDER BY depth ASC;",
    },
    {
      label: '覆盖度 > 80% 的 contig',
      query:
        "SELECT chromosome, ROUND(AVG(CASE WHEN depth > 0 THEN 1 ELSE 0 END) * 100, 2) as coverage_pct FROM coverage GROUP BY chromosome HAVING AVG(CASE WHEN depth > 0 THEN 1 ELSE 0 END) > 0.8 ORDER BY coverage_pct DESC;",
    },
  ];

  useEffect(() => {
    const loadStats = async () => {
      try {
        await queryCache.init();
        const stats = await queryCache.getStats();
        setCacheStats({ shards: stats.shardCount, queries: stats.metaCount, rows: stats.totalRows });
      } catch (e) {
        // IndexedDB 可能不可用，静默失败
      }
    };
    loadStats();
  }, []);

  const updateCacheStats = async () => {
    try {
      const stats = await queryCache.getStats();
      setCacheStats({ shards: stats.shardCount, queries: stats.metaCount, rows: stats.totalRows });
    } catch (_e) {
      // ignore
    }
  };

  const runQuery = async (page: number = 1, pSize: number = pageSize) => {
    if (!query.trim()) return;

    setIsRunning(true);
    setError(null);
    setOomFallback(false);
    setFromCache(false);

    let currentPSize = pSize;
    let attempts = 0;
    const maxAttempts = 3;

    while (attempts < maxAttempts) {
      attempts++;

      try {
        const result = await shardedQueryWithCache(
          (offset, limit) => queryDuckDBSharded(query.trim(), offset, limit),
          query.trim(),
          page,
          currentPSize,
          SHARD_SIZE
        );

        setResults(result.rows);
        setCurrentPage(page);
        setPageSize(currentPSize);
        setTotalRows(result.rows.length);
        setIsTruncated(result.truncated);
        setFromCache(result.fromCache);

        if (result.totalRows !== undefined) {
          setEstimatedTotal(result.totalRows);
        } else if (result.truncated) {
          setEstimatedTotal(null);
          getDuckDBRowCount(query.trim())
            .then((count) => setEstimatedTotal(count))
            .catch(() => {});
        } else {
          setEstimatedTotal(result.rows.length);
        }

        if (page === 1) {
          setQueryHistory((prev) => [query.trim(), ...prev.filter((q) => q !== query.trim())].slice(0, 20));
        }

        updateCacheStats();
        break;
      } catch (e: any) {
        const msg = e?.message || String(e);

        if ((msg.includes('out of memory') || msg.includes('MemoryError')) && attempts < maxAttempts) {
          currentPSize = Math.floor(currentPSize / 4);
          if (currentPSize < 50) {
            setError(
              `内存不足，即使缩小分页至 50 行仍失败。\n` +
              `请添加 WHERE 条件缩小数据范围，或使用聚合查询。`
            );
            setOomFallback(true);
            break;
          }
          setOomFallback(true);
          setError(`内存不足，已自动将分页大小缩小至 ${currentPSize} 行重试...`);
          continue;
        }

        setError(msg);
        setOomFallback(false);
        break;
      }
    }

    setIsRunning(false);
  };

  const loadNextPage = useCallback(() => {
    runQuery(currentPage + 1, pageSize);
  }, [currentPage, pageSize, query]);

  const loadPrevPage = useCallback(() => {
    if (currentPage > 1) {
      runQuery(currentPage - 1, pageSize);
    }
  }, [currentPage, pageSize, query]);

  const clearCache = async () => {
    try {
      await queryCache.clearAll();
      updateCacheStats();
    } catch (e) {
      console.error('Failed to clear cache:', e);
    }
  };

  const runFullExport = useCallback(async () => {
    if (!query.trim()) return;
    setIsRunning(true);
    setError(null);

    try {
      const allRows: Array<Record<string, any>> = [];
      let page = 1;
      const exportPageSize = 1000;
      let hasMore = true;

      while (hasMore && allRows.length < 500000) {
        const result = await shardedQueryWithCache(
          (offset, limit) => queryDuckDBSharded(query.trim(), offset, limit),
          query.trim(),
          page,
          exportPageSize,
          SHARD_SIZE
        );
        allRows.push(...result.rows);
        hasMore = result.truncated;
        page++;

        if (allRows.length > 100000 && hasMore) {
          setError('导出数据量超过 10 万行，已截断。请添加 WHERE 条件缩小范围。');
          break;
        }
      }

      if (allRows.length > 0) {
        const headers = Object.keys(allRows[0]);
        const csv = [
          headers.join(','),
          ...allRows.map((row) => headers.map((h) => JSON.stringify(row[h] ?? '')).join(',')),
        ].join('\n');
        downloadFile(csv, 'query_results_full.csv', 'text/csv');
      }

      updateCacheStats();
    } catch (e: any) {
      setError(e?.message || '导出失败');
    } finally {
      setIsRunning(false);
    }
  }, [query]);

  const exportResults = () => {
    if (!results || results.length === 0) return;

    const headers = Object.keys(results[0]);
    const csv = [
      headers.join(','),
      ...results.map((row) => headers.map((h) => JSON.stringify(row[h] ?? '')).join(',')),
    ].join('\n');

    downloadFile(csv, 'query_results.csv', 'text/csv');
  };

  const exportAsJson = () => {
    if (!results || results.length === 0) return;
    const json = JSON.stringify(results, null, 2);
    downloadFile(json, 'query_results.json', 'application/json');
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.ctrlKey && e.key === 'Enter') {
      setCurrentPage(1);
      runQuery(1, pageSize);
    }
  };

  const rowInfo = isTruncated
    ? `${totalRows}+ 行 (已截断${estimatedTotal ? `，估计共 ${estimatedTotal.toLocaleString()} 行` : ''})`
    : `${totalRows} 行`;

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-xl font-bold">SQL 查询</h2>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1 text-sm">
            <input
              type="checkbox"
              checked={true}
              onChange={() => {}}
              className="mr-1"
            />
            IndexedDB 缓存
          </label>
          <button
            onClick={clearCache}
            className="px-2 py-1 text-xs border rounded hover:bg-gray-50"
          >
            清除缓存
          </button>
          <button
            onClick={() => setShowHistory(!showHistory)}
            className="px-3 py-1.5 text-sm border rounded hover:bg-gray-50"
          >
            历史记录
          </button>
          <button
            onClick={exportResults}
            disabled={!results || results.length === 0}
            className="px-3 py-1.5 text-sm border rounded hover:bg-gray-50 disabled:opacity-50"
          >
            导出当前页 CSV
          </button>
          <button
            onClick={exportAsJson}
            disabled={!results || results.length === 0}
            className="px-3 py-1.5 text-sm border rounded hover:bg-gray-50 disabled:opacity-50"
          >
            导出 JSON
          </button>
          {results && results.length > 0 && (
            <button
              onClick={runFullExport}
              disabled={isRunning}
              className="px-3 py-1.5 text-sm border border-amber-400 rounded hover:bg-amber-50 text-amber-700"
            >
              全量导出 CSV
            </button>
          )}
          <button
            onClick={() => { setCurrentPage(1); runQuery(1, pageSize); }}
            disabled={isRunning || !query.trim()}
            className="px-4 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50"
          >
            {isRunning ? '执行中...' : '运行查询 (Ctrl+Enter)'}
          </button>
        </div>
      </div>

      <div className="mb-4 p-3 bg-gray-50 border rounded flex items-center justify-between text-xs">
        <div className="flex items-center gap-4">
          <span className="text-gray-500">
            缓存状态: <span className={cacheStats.shards > 0 ? 'text-green-600' : 'text-gray-400'}>
              {cacheStats.shards} 个分片 / {cacheStats.queries} 个查询 / {cacheStats.rows.toLocaleString()} 行
            </span>
          </span>
          <span className="text-gray-500">分片大小: {SHARD_SIZE.toLocaleString()} 行</span>
          <span className="text-gray-500">最大分片: {MAX_SHARDS_PER_QUERY}</span>
        </div>
        {fromCache && (
          <span className="text-green-600 font-medium">✓ 从 IndexedDB 缓存读取</span>
        )}
      </div>

      {oomFallback && (
        <div className="mb-4 p-3 bg-amber-50 border border-amber-300 rounded text-amber-800 text-sm">
          <p className="font-medium">内存优化模式已启用</p>
          <p className="text-xs mt-1">
            当前分页大小: {pageSize} 行。如需查询更多数据，请添加 WHERE 条件或使用聚合函数。
          </p>
        </div>
      )}

      <div className="grid grid-cols-4 gap-4 mb-4">
        {sampleQueries.map((q, i) => (
          <button
            key={i}
            onClick={() => setQuery(q.query)}
            className="p-3 text-left text-sm bg-white border rounded hover:bg-blue-50 hover:border-blue-300 transition-colors"
          >
            <span className="font-medium">{q.label}</span>
          </button>
        ))}
      </div>

      {showHistory && queryHistory.length > 0 && (
        <div className="mb-4 p-4 bg-gray-50 border rounded">
          <div className="flex items-center justify-between mb-2">
            <h4 className="font-medium text-sm">查询历史</h4>
            <button
              onClick={() => setQueryHistory([])}
              className="text-xs text-gray-500 hover:text-red-500"
            >
              清空历史
            </button>
          </div>
          <div className="space-y-1 max-h-32 overflow-y-auto">
            {queryHistory.map((q, i) => (
              <div
                key={i}
                onClick={() => {
                  setQuery(q);
                  setShowHistory(false);
                }}
                className="p-2 text-xs font-mono bg-white border rounded cursor-pointer hover:bg-blue-50 truncate"
              >
                {q}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="flex-1 flex flex-col gap-4 overflow-hidden">
        <div className="flex-1 flex flex-col overflow-hidden">
          <label className="text-sm font-medium mb-1">SQL 查询语句</label>
          <textarea
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="输入 SQL 查询语句..."
            className="flex-1 p-3 border rounded font-mono text-sm resize-none focus:outline-none focus:ring-2 focus:ring-blue-500"
            spellCheck={false}
          />
        </div>

        {error && (
          <div className="p-4 bg-red-50 border border-red-200 rounded text-red-700">
            <p className="font-medium text-sm">查询错误</p>
            <p className="text-sm mt-1 font-mono whitespace-pre-wrap">{error}</p>
          </div>
        )}

        {results && (
          <div className="flex-1 flex flex-col overflow-hidden">
            <div className="flex items-center justify-between mb-2">
              <label className="text-sm font-medium">
                查询结果 ({rowInfo}) — 第 {currentPage} 页
              </label>
              <div className="flex items-center gap-2">
                <span className="text-xs text-gray-500">每页:</span>
                <select
                  value={pageSize}
                  onChange={(e) => {
                    const newSize = parseInt(e.target.value, 10);
                    setPageSize(newSize);
                  }}
                  className="text-xs border rounded px-1 py-0.5"
                >
                  <option value={100}>100</option>
                  <option value={500}>500</option>
                  <option value={1000}>1,000</option>
                  <option value={2000}>2,000</option>
                </select>
              </div>
            </div>
            <div className="flex-1 overflow-auto border rounded">
              {results.length === 0 ? (
                <div className="p-8 text-center text-gray-400">
                  查询成功，但未返回任何数据
                </div>
              ) : (
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 sticky top-0">
                    <tr>
                      {Object.keys(results[0]).map((key) => (
                        <th
                          key={key}
                          className="px-3 py-2 text-left font-medium text-gray-700 border-b border-r last:border-r-0"
                        >
                          {key}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {results.map((row, rowIndex) => (
                      <tr
                        key={rowIndex}
                        className={rowIndex % 2 === 0 ? 'bg-white' : 'bg-gray-50'}
                      >
                        {Object.values(row).map((value, colIndex) => (
                          <td
                            key={colIndex}
                            className="px-3 py-2 border-b border-r last:border-r-0 font-mono text-xs truncate max-w-xs"
                            title={String(value ?? '')}
                          >
                            {value === null || value === undefined ? (
                              <span className="text-gray-400">NULL</span>
                            ) : typeof value === 'number' ? (
                              <span className="text-blue-600">
                                {Number.isInteger(value) ? value : value.toFixed(4)}
                              </span>
                            ) : typeof value === 'boolean' ? (
                              <span
                                className={`px-1.5 py-0.5 rounded text-xs ${
                                  value ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'
                                }`}
                              >
                                {value ? 'TRUE' : 'FALSE'}
                              </span>
                            ) : (
                              String(value)
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="flex items-center justify-between mt-2">
              <button
                onClick={loadPrevPage}
                disabled={currentPage <= 1 || isRunning}
                className="px-3 py-1.5 text-sm border rounded hover:bg-gray-50 disabled:opacity-50"
              >
                上一页
              </button>
              <span className="text-sm text-gray-600">
                第 {currentPage} 页 | 每页 {pageSize} 行
                {isTruncated && ' (可能还有更多数据)'}
              </span>
              <button
                onClick={loadNextPage}
                disabled={!isTruncated || isRunning}
                className="px-3 py-1.5 text-sm border rounded hover:bg-gray-50 disabled:opacity-50"
              >
                下一页
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="mt-4 p-4 bg-blue-50 border border-blue-200 rounded">
        <h4 className="font-medium text-sm text-blue-800 mb-2">关于 DuckDB 数据层</h4>
        <p className="text-xs text-blue-700 mb-2">
          本工作台使用 DuckDB WASM 版本，配合 IndexedDB 分片缓存机制。大查询结果会自动分为 {SHARD_SIZE.toLocaleString()} 行的分片进行缓存，
          避免重复查询和内存溢出。超过 1000 个 contig 时会自动降级至分片查询。
        </p>
        <div className="grid grid-cols-3 gap-4 text-xs text-blue-700">
          <div>
            <p className="font-medium">可用数据表:</p>
            <ul className="list-disc list-inside mt-1">
              <li>alignment_stats - 比对统计</li>
              <li>coverage - 覆盖度数据</li>
              <li>variants - 变异数据</li>
              <li>read_groups - 测序分组</li>
            </ul>
          </div>
          <div>
            <p className="font-medium">OOM 解决方案:</p>
            <ul className="list-disc list-inside mt-1">
              <li>自动缩小分页重试</li>
              <li>IndexedDB 分片缓存</li>
              <li>WHERE 条件分批</li>
              <li>聚合查询优先</li>
            </ul>
          </div>
          <div>
            <p className="font-medium">缓存特性:</p>
            <ul className="list-disc list-inside mt-1">
              <li>5 分钟 TTL 自动过期</li>
              <li>LRU 自动淘汰</li>
              <li>可手动清除</li>
              <li>支持开关控制</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
};

export default SQLPanel;
