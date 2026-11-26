import { Link } from 'react-router-dom';
import { Button, EmptyState } from '../../components/ui/ui';
import './module-pages.css';

export function NotFoundPage() {
  return <main className="not-found-page"><div><p className="ui-eyebrow">404 · Page not found</p><EmptyState title="This page isn't here" description="The link may have moved, or the address may be incorrect." /><Link to="/dashboard"><Button variant="secondary">Back to your workspace</Button></Link></div></main>;
}
