import { useEffect } from 'react';
import { AboutDialog } from './layout/AboutDialog';
import { Header } from './layout/Header';
import { HelpDialog } from './layout/HelpDialog';
import { LayerMenu } from './layout/LayerMenu';
import { Legend } from './layout/Legend';
import { MapView } from './map/MapView';
import { ReplayBar } from './recording/ReplayBar';
import { useSoundingLoader } from './sounding/controller';
import { SoundingPanel } from './sounding/SoundingPanel';
import { startApp } from './state/startup';
import { useApp } from './state/store';
import { TimeBar } from './time/TimeBar';
import { useAnimation } from './time/useAnimation';
import { useKeyboardShortcuts } from './time/useKeyboardShortcuts';

let started = false;

export function App() {
  useEffect(() => {
    if (started) return;
    started = true;
    void startApp();
  }, []);
  useAnimation();
  useKeyboardShortcuts();
  useSoundingLoader();
  const manifestError = useApp((s) => s.manifestError);
  // While a recording is played back the page shows the recording: its own controls are switched off.
  const replaying = useApp((s) => !!s.replay);

  return (
    <div className="app">
      <Header />
      <div className="replay-lock" inert={replaying}>
        <TimeBar />
      </div>
      <ReplayBar />
      {manifestError && (
        <div className="banner" role="status">
          The list of precipitation-type forecasts could not be loaded, so only HRRR fields are shown. ({manifestError})
        </div>
      )}
      <main className="main">
        <div className="map-area">
          <MapView />
          <div className="replay-lock" inert={replaying}>
            <LayerMenu />
          </div>
          <Legend />
        </div>
        <SoundingPanel />
      </main>
      <HelpDialog />
      <AboutDialog />
    </div>
  );
}
