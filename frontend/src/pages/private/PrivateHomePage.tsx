import { LogOut } from 'lucide-react';
import { useAuth } from '../../auth/auth-context';
import './private-home.css';

export function PrivateHomePage() {
  const { account, logout } = useAuth();
  return (
    <main className="private-home">
      <div className="private-home__brand">SatHSec-Zen</div>
      <section className="private-home__card">
        <p className="private-home__eyebrow">Private workspace</p>
        <h1>Welcome, {account?.displayName ?? account?.username}</h1>
        <p>Your owner session is active. The dashboard arrives in the next milestone.</p>
        <button type="button" onClick={() => void logout()}><LogOut size={17} aria-hidden="true" /> Sign Out</button>
      </section>
    </main>
  );
}
