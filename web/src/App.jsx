import { useEffect } from 'react';
import Guest from './pages/Guest.jsx';
import Host from './pages/Host.jsx';

export default function App() {
  const isHost = window.location.pathname.startsWith('/host');

  useEffect(() => {
    if (!isHost) document.title = "SMTE's Music Queue — คิวเพลงรถทัวร์";
  }, [isHost]);

  return isHost ? <Host /> : <Guest />;
}
