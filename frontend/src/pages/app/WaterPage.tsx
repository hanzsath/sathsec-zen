import { Droplets } from 'lucide-react';
import { Card, CircularProgress, EmptyState, PageHeader } from '../../components/ui/ui';
import './module-pages.css';

export function WaterPage() {
  return <div className="module-page module-page--water"><PageHeader title="Water Tracker" description="A gentle place to notice your daily hydration." /><Card className="water-preview-card"><div className="water-preview-card__progress"><CircularProgress value={null} label="Water progress not available yet" tone="water" /></div><div className="water-preview-card__copy"><p className="ui-eyebrow">Today's overview</p><h2>Ready when you are</h2><p>Daily totals and goals will be shown here once water tracking is available. No intake has been recorded by this preview.</p></div></Card><Card className="module-empty-card module-empty-card--compact"><EmptyState title="No water entries to show" description="Water logging and history will be available in a later milestone." icon={<Droplets size={20} />} /></Card></div>;
}
