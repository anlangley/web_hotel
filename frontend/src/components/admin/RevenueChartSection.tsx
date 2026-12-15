import React, { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { FaChartArea, FaChartBar, FaArrowUp, FaArrowDown, FaWallet } from 'react-icons/fa';
import { apiClient } from '../../services/api';
import { Card } from '../ui/Card';
import { Skeleton } from '../feedback/Skeleton';

type RevenueRange = '7d' | '30d' | '12m';
type ChartMode = 'area' | 'bar';

interface RevenuePoint {
  key: string;
  label: string;
  revenue: number;
  bookingsCount: number;
}

interface MethodStat {
  method: string;
  label: string;
  revenue: number;
  count: number;
  percent: number;
}

interface RevenueSummary {
  totalRevenue: number;
  previousRevenue: number;
  totalPaidBookings: number;
  avgOrderValue: number;
  growthPercent: number;
}

interface RevenueChartData {
  range: RevenueRange;
  series: RevenuePoint[];
  summary: RevenueSummary;
  byMethod: MethodStat[];
}

const RANGE_OPTIONS: Array<{ value: RevenueRange; label: string }> = [
  { value: '7d', label: '7 ngày' },
  { value: '30d', label: '30 ngày' },
  { value: '12m', label: '12 tháng' },
];

const METHOD_COLORS: Record<string, string> = {
  VIETQR: '#0284C7',
  WALLET: '#D4AF37',
  CASH: '#059669',
  MOMO: '#9333EA',
};

const FALLBACK_COLORS = ['#0F172A', '#B38628', '#2563EB', '#10B981'];

function formatVndFull(amount: number): string {
  return `${new Intl.NumberFormat('vi-VN').format(Math.round(amount))} ₫`;
}

function formatCompactVnd(value: number): string {
  if (value >= 1_000_000_000) {
    return `${(value / 1_000_000_000).toFixed(1).replace(/\.0$/, '')}tỷ`;
  }
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}tr`;
  }
  if (value >= 1_000) {
    return `${Math.round(value / 1_000)}k`;
  }
  return String(value);
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: RevenuePoint }>;
  label?: string;
}

const RevenueTooltip: React.FC<CustomTooltipProps> = ({ active, payload, label }) => {
  if (!active || !payload || payload.length === 0 || !payload[0]?.payload) {
    return null;
  }
  const point = payload[0].payload;
  return (
    <div className="revenue-tooltip">
      <div className="revenue-tooltip-date">Mốc: {label}</div>
      <div className="revenue-tooltip-val">{formatVndFull(point.revenue)}</div>
      <div className="revenue-tooltip-sub">{point.bookingsCount} đơn đã thanh toán</div>
    </div>
  );
};

export const RevenueChartSection: React.FC = () => {
  const [range, setRange] = useState<RevenueRange>('30d');
  const [chartMode, setChartMode] = useState<ChartMode>('area');
  const [data, setData] = useState<RevenueChartData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    let active = true;
    const fetchChart = async () => {
      setIsLoading(true);
      setErrorMsg('');
      try {
        const res = await apiClient.get(`/admin/revenue-chart?range=${range}`);
        if (active && res.data?.success) {
          setData(res.data.data);
        }
      } catch (err: any) {
        if (active) {
          setErrorMsg(err?.response?.data?.message || 'Không thể tải dữ liệu biểu đồ doanh số.');
        }
      } finally {
        if (active) setIsLoading(false);
      }
    };
    void fetchChart();
    return () => {
      active = false;
    };
  }, [range]);

  const series = data?.series || [];
  const summary = data?.summary;
  const byMethod = data?.byMethod || [];
  const hasAnyRevenue = (summary?.totalRevenue || 0) > 0;
  const isPositiveGrowth = (summary?.growthPercent ?? 0) >= 0;

  return (
    <div className="revenue-analytics-grid">
      {/* ── MAIN TIME-SERIES REVENUE CHART ── */}
      <Card padding="lg" className="revenue-chart-card">
        <div className="revenue-chart-header">
          <div>
            <h2 className="revenue-chart-title">Biểu Đồ Doanh Số</h2>
            <p className="revenue-chart-subtitle">
              Doanh thu thực thu từ các đơn đã thanh toán (không tính đơn hủy)
            </p>
          </div>

          <div className="revenue-controls">
            <div className="revenue-range-tabs" role="tablist" aria-label="Khoảng thời gian">
              {RANGE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  role="tab"
                  aria-selected={range === opt.value}
                  className={`revenue-range-btn ${range === opt.value ? 'active' : ''}`}
                  onClick={() => setRange(opt.value)}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="revenue-mode-tabs" aria-label="Kiểu biểu đồ">
              <button
                type="button"
                className={`revenue-mode-btn ${chartMode === 'area' ? 'active' : ''}`}
                onClick={() => setChartMode('area')}
                title="Biểu đồ vùng"
                aria-label="Biểu đồ vùng"
              >
                <FaChartArea size={14} />
              </button>
              <button
                type="button"
                className={`revenue-mode-btn ${chartMode === 'bar' ? 'active' : ''}`}
                onClick={() => setChartMode('bar')}
                title="Biểu đồ cột"
                aria-label="Biểu đồ cột"
              >
                <FaChartBar size={14} />
              </button>
            </div>
          </div>
        </div>

        {/* Summary Strip */}
        <div className="revenue-summary-strip">
          <div className="revenue-summary-item">
            <span className="revenue-summary-label">Tổng doanh thu kỳ</span>
            <strong className="revenue-summary-value gold">
              {isLoading ? <Skeleton width="120px" height="22px" /> : formatVndFull(summary?.totalRevenue || 0)}
            </strong>
          </div>
          <div className="revenue-summary-item">
            <span className="revenue-summary-label">Đơn đã thanh toán</span>
            <strong className="revenue-summary-value">
              {isLoading ? <Skeleton width="60px" height="22px" /> : `${summary?.totalPaidBookings || 0} đơn`}
            </strong>
          </div>
          <div className="revenue-summary-item">
            <span className="revenue-summary-label">Trung bình / đơn</span>
            <strong className="revenue-summary-value">
              {isLoading ? <Skeleton width="100px" height="22px" /> : formatVndFull(summary?.avgOrderValue || 0)}
            </strong>
          </div>
          <div className="revenue-summary-item">
            <span className="revenue-summary-label">So với kỳ trước</span>
            {isLoading ? (
              <Skeleton width="76px" height="24px" />
            ) : (
              <span className={`revenue-growth-badge ${isPositiveGrowth ? 'up' : 'down'}`}>
                {isPositiveGrowth ? <FaArrowUp size={10} /> : <FaArrowDown size={10} />}
                {Math.abs(summary?.growthPercent || 0)}%
              </span>
            )}
          </div>
        </div>

        {/* Chart Area */}
        <div className="revenue-chart-canvas">
          {isLoading ? (
            <Skeleton height="300px" borderRadius="12px" />
          ) : errorMsg ? (
            <div className="revenue-empty-state">{errorMsg}</div>
          ) : !hasAnyRevenue ? (
            <div className="revenue-empty-state">
              Chưa có giao dịch thanh toán nào trong khoảng thời gian này.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height={300}>
              {chartMode === 'area' ? (
                <AreaChart data={series} margin={{ top: 12, right: 12, left: 4, bottom: 0 }}>
                  <defs>
                    <linearGradient id="luxGoldGradient" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#D4AF37" stopOpacity={0.38} />
                      <stop offset="95%" stopColor="#D4AF37" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#EAE6DF" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: '#576071', fontSize: 12 }}
                    axisLine={{ stroke: '#E5E7EB' }}
                    tickLine={false}
                    minTickGap={16}
                  />
                  <YAxis
                    tickFormatter={formatCompactVnd}
                    tick={{ fill: '#576071', fontSize: 12 }}
                    axisLine={false}
                    tickLine={false}
                    width={56}
                  />
                  <Tooltip content={<RevenueTooltip />} />
                  <Area
                    type="monotone"
                    dataKey="revenue"
                    stroke="#B38628"
                    strokeWidth={2.5}
                    fill="url(#luxGoldGradient)"
                    activeDot={{ r: 5, fill: '#0F172A', stroke: '#D4AF37', strokeWidth: 2 }}
                  />
                </AreaChart>
              ) : (
                <BarChart data={series} margin={{ top: 12, right: 12, left: 4, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#EAE6DF" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: '#576071', fontSize: 12 }}
                    axisLine={{ stroke: '#E5E7EB' }}
                    tickLine={false}
                    minTickGap={16}
                  />
                  <YAxis
                    tickFormatter={formatCompactVnd}
                    tick={{ fill: '#576071', fontSize: 12 }}
                    axisLine={false}
                    tickLine={false}
                    width={56}
                  />
                  <Tooltip content={<RevenueTooltip />} />
                  <Bar dataKey="revenue" fill="#D4AF37" radius={[6, 6, 0, 0]} maxBarSize={36} />
                </BarChart>
              )}
            </ResponsiveContainer>
          )}
        </div>
      </Card>

      {/* ── PAYMENT METHOD BREAKDOWN DONUT ── */}
      <Card padding="lg" className="revenue-method-card">
        <div className="revenue-method-header">
          <h3 className="revenue-chart-title">Cơ Cấu Thanh Toán</h3>
          <p className="revenue-chart-subtitle">Tỷ trọng doanh thu theo kênh</p>
        </div>

        {isLoading ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginTop: '16px' }}>
            <Skeleton height="200px" borderRadius="12px" />
            <Skeleton height="44px" borderRadius="10px" />
            <Skeleton height="44px" borderRadius="10px" />
          </div>
        ) : byMethod.length === 0 ? (
          <div className="revenue-empty-state" style={{ minHeight: '260px' }}>
            <FaWallet size={24} style={{ opacity: 0.45, marginBottom: '8px' }} />
            <span>Chưa có dữ liệu thanh toán</span>
          </div>
        ) : (
          <>
            <div className="revenue-donut-wrap">
              <ResponsiveContainer width="100%" height={210}>
                <PieChart>
                  <Pie
                    data={byMethod}
                    dataKey="revenue"
                    nameKey="label"
                    innerRadius={54}
                    outerRadius={82}
                    paddingAngle={3}
                  >
                    {byMethod.map((item, idx) => (
                      <Cell
                        key={item.method}
                        fill={METHOD_COLORS[item.method] || FALLBACK_COLORS[idx % FALLBACK_COLORS.length]}
                      />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(value) => formatVndFull(Number(value || 0))}
                    contentStyle={{
                      borderRadius: '10px',
                      border: '1px solid rgba(197, 168, 128, 0.4)',
                      fontSize: '0.82rem',
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>

            <div className="method-legend-list">
              {byMethod.map((item, idx) => {
                const color = METHOD_COLORS[item.method] || FALLBACK_COLORS[idx % FALLBACK_COLORS.length];
                return (
                  <div key={item.method} className="method-legend-item">
                    <div className="method-legend-left">
                      <span className="method-dot" style={{ backgroundColor: color }} />
                      <div>
                        <div className="method-legend-name">{item.label}</div>
                        <div className="method-legend-count">{item.count} đơn</div>
                      </div>
                    </div>
                    <div className="method-legend-right">
                      <div className="method-legend-amount">{formatVndFull(item.revenue)}</div>
                      <div className="method-legend-pct">{item.percent}%</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </Card>
    </div>
  );
};
