import { CheckSquare } from 'lucide-react';
import { EmptyState, PageHeader, Card } from '../../components/ui/ui';
import './module-pages.css';

export function TasksPage() {
  return <div className="module-page module-page--tasks"><PageHeader title="Tasks" description="A clear place for the things you want to get done." /><Card className="module-empty-card"><EmptyState title="Nothing on your list yet" description="Task lists, categories and filters will be available in the task management milestone." icon={<CheckSquare size={20} />} /></Card></div>;
}
