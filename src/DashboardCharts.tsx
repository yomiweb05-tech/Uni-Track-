import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { Dashboard } from './types'

const colors = ['#7664dd', '#5a9ee8', '#35ae86', '#e7aa4f', '#dd716d', '#a2a3ad']

export default function DashboardCharts({ data }: { data: Dashboard | null }) {
  const statusData = data
    ? Object.entries(data.asset_statuses).map(([name, value]) => ({ name: name.replaceAll('_', ' '), value }))
    : []
  const categoryData = data
    ? Object.entries(data.inventory_by_category).map(([name, value]) => ({ name, value }))
    : []

  return (
    <section className="chart-grid">
      <article className="panel trend-panel">
        <div className="panel-heading">
          <div>
            <h3>Asset status</h3>
            <p>Current distribution by lifecycle status</p>
          </div>
          <span className="period-chip">Live sync</span>
        </div>
        {statusData.length ? (
          <div className="chart-body">
            <div className="donut-wrap">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={statusData}
                    dataKey="value"
                    nameKey="name"
                    innerRadius="64%"
                    outerRadius="88%"
                    paddingAngle={3}
                    stroke="none"
                  >
                    {statusData.map((item, index) => (
                      <Cell key={item.name} fill={colors[index % colors.length]} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(value) => [`${value}`, 'Assets']} />
                </PieChart>
              </ResponsiveContainer>
              <div className="donut-center">
                <b className="tabular-nums">{data?.total_assets ?? 0}</b>
                <span>Total assets</span>
              </div>
            </div>
            <div className="legend-list">
              {statusData.map((item, index) => (
                <div className="legend-item" key={item.name}>
                  <span className="legend-dot" style={{ background: colors[index % colors.length] }} />
                  <span className="legend-name">{item.name}</span>
                  <b className="tabular-nums">{item.value}</b>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <EmptyState text="Add assets to see their status distribution." />
        )}
      </article>
      <article className="panel trend-panel">
        <div className="panel-heading">
          <div>
            <h3>Inventory by category</h3>
            <p>Units currently recorded in stock</p>
          </div>
          <span className="trend-tag">Inventory</span>
        </div>
        {categoryData.length ? (
          <div className="area-chart">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={categoryData} margin={{ top: 10, right: 12, left: -14, bottom: 0 }}>
                <defs>
                  <linearGradient id="stockFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#7664dd" stopOpacity={0.2} />
                    <stop offset="100%" stopColor="#7664dd" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="#f0eff4" vertical={false} />
                <XAxis dataKey="name" tickLine={false} axisLine={false} tick={{ fill: '#9694a3', fontSize: 12 }} />
                <YAxis tickLine={false} axisLine={false} tick={{ fill: '#9694a3', fontSize: 12 }} />
                <Tooltip />
                <Area type="monotone" dataKey="value" stroke="#7664dd" strokeWidth={2.5} fill="url(#stockFill)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <EmptyState text="Inventory categories will appear here once stock is recorded." />
        )}
      </article>
    </section>
  )
}

function EmptyState({ text }: { text: string }) {
  return (
    <div className="empty-state">
      <p>{text}</p>
    </div>
  )
}
