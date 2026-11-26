import { MoonStar } from 'lucide-react';
import { Card, EmptyState, PageHeader } from '../../components/ui/ui';
import './module-pages.css';

export function SleepPage() {
  return <div className="module-page module-page--sleep"><PageHeader title="Sleep Tracker" description="A calm space for your personal sleep journal." /><div className="sleep-summary-grid"><Card className="sleep-summary-card"><span className="sleep-summary-card__icon"><MoonStar size={19} aria-hidden="true" /></span><p className="ui-eyebrow">Recent sleep</p><strong>Not available yet</strong><span>Sleep summaries will appear here.</span></Card><Card className="sleep-summary-card sleep-summary-card--soft"><span className="sleep-summary-card__icon"><MoonStar size={19} aria-hidden="true" /></span><p className="ui-eyebrow">Sleep history</p><strong>Not available yet</strong><span>No sleep sessions have been loaded.</span></Card></div><Card className="module-empty-card module-empty-card--compact"><EmptyState title="Your sleep journal is waiting" description="Sleep entries, summaries and history will be available in a later milestone." icon={<MoonStar size={20} />} /></Card></div>;
}
