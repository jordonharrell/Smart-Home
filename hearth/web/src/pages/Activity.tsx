// Household activity log: who did what, and when.
import { useEffect, useState } from 'react';
import { api } from '../api';
import { Avatar, Empty, PageHeader } from '../components/ui';
import { Icon } from '../icons';
import { toastError, useStore } from '../store';
import type { ActivityItem } from '../types';

const dayLabel = (ts: number) => {
  const d = new Date(ts);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
};

export function Activity() {
  const tick = useStore((s) => s.activityTick);
  const [items, setItems] = useState<ActivityItem[] | null>(null);
  const [more, setMore] = useState(true);
  const [colors, setColors] = useState<Record<string, string>>({});
  const isAdmin = useStore((s) => s.me!.perms.admin);
  const me = useStore((s) => s.me!);

  useEffect(() => {
    api.get<{ items: ActivityItem[] }>('/api/activity')
      .then((res) => { setItems(res.items); setMore(res.items.length >= 60); })
      .catch(toastError);
  }, [tick]);

  useEffect(() => {
    if (!isAdmin) return;
    api.get<{ users: { id: string; color: string }[] }>('/api/admin/family')
      .then((res) => setColors(Object.fromEntries(res.users.map((u) => [u.id, u.color]))))
      .catch(() => {});
  }, [isAdmin]);

  const loadMore = async () => {
    if (!items?.length) return;
    try {
      const res = await api.get<{ items: ActivityItem[] }>(`/api/activity?before=${items[items.length - 1].id}`);
      setItems([...items, ...res.items]);
      setMore(res.items.length >= 60);
    } catch (err) { toastError(err); }
  };

  let lastDay = '';
  return (
    <div className="page narrow">
      <PageHeader title="Activity" subtitle="What's been happening at home." />
      {items && items.length === 0 && <Empty icon="activity" title="Nothing yet">When someone controls a device, it shows up here.</Empty>}
      <ul className="activity">
        {items?.map((item) => {
          const day = dayLabel(item.ts);
          const header = day !== lastDay ? <li className="activity-day" key={`d${item.id}`}>{day}</li> : null;
          lastDay = day;
          const color = item.userId === me.id ? me.color : colors[item.userId ?? ''] ?? '#8a8378';
          return [
            header,
            <li key={item.id} className="activity-item">
              {item.userId ? <Avatar name={item.userName} color={color} size={32} />
                : <span className="avatar system" style={{ width: 32, height: 32 }}><Icon name="sparkles" size={16} /></span>}
              <span className="grow"><strong>{item.userName}</strong> {item.summary}</span>
              <time className="muted small num" dateTime={new Date(item.ts).toISOString()}>
                {new Date(item.ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
              </time>
            </li>,
          ];
        })}
      </ul>
      {items && items.length > 0 && more && <button className="btn center-btn" onClick={loadMore}>Show older</button>}
    </div>
  );
}
