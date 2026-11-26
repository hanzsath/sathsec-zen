import { useEffect, useState } from 'react';
import { fetchHealth } from './services/api';
import './styles/app.css';

export function App() {
  const [apiState, setApiState] = useState<'checking' | 'available' | 'unavailable'>('checking');

  useEffect(() => {
    let active = true;
    fetchHealth()
      .then(() => active && setApiState('available'))
      .catch(() => active && setApiState('unavailable'));
    return () => { active = false; };
  }, []);

  return (
    <main className="foundation" aria-live="polite">
      <div className="foundation__mark" aria-hidden="true">Z</div>
      <p className="foundation__wordmark">SatHSec-Zen</p>
      <h1>Plan. Focus. Live.</h1>
      <p className="foundation__status">
        {apiState === 'checking' && 'Connecting to your private workspace…'}
        {apiState === 'available' && 'Your workspace is ready.'}
        {apiState === 'unavailable' && 'The application service is not available yet.'}
      </p>
    </main>
  );
}
