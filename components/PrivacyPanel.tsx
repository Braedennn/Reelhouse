'use client';

import * as React from 'react';
import { ChevronDown, ChevronUp, ShieldCheck, Trash2 } from 'lucide-react';
import { clearAllLocalData } from '@/lib/store';
import { cn } from '@/lib/utils';

interface PrivacyPanelProps {
  readonly television?: boolean;
  readonly focusClassName?: string;
}

export function PrivacyPanel({ television = false, focusClassName = '' }: PrivacyPanelProps) {
  const [showPolicy, setShowPolicy] = React.useState(false);
  const [confirming, setConfirming] = React.useState(false);
  const [cleared, setCleared] = React.useState(false);
  const buttonClass = television
    ? cn(
        'rounded-full border border-white/10 bg-white/[0.025] text-ivory/78 outline-none transition hover:border-volt/35 hover:bg-white/[0.055] hover:text-ivory focus:ring-2 focus:ring-ivory focus:ring-offset-2 focus:ring-offset-night-950',
        'px-3.5 py-2 text-[11px] xl:px-5 xl:py-3 xl:text-[14px]',
        focusClassName,
      )
    : cn(
        'rounded-lg border border-edge bg-void-850 text-ink-200 outline-none transition hover:border-edge-hi hover:text-white focus:ring-2 focus:ring-gold',
        'px-3 py-2 text-[12px]',
        focusClassName,
      );

  function clearData() {
    clearAllLocalData();
    setConfirming(false);
    setCleared(true);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          {...(television ? { 'data-tv-focus': true, 'data-focus-key': 'privacy-policy' } : {})}
          aria-expanded={showPolicy}
          aria-controls="reelhouse-privacy-policy"
          onClick={() => setShowPolicy((value) => !value)}
          className={buttonClass}
        >
          <span className="flex items-center gap-2">
            <ShieldCheck className={cn('h-4 w-4', television ? 'text-volt' : 'text-gold')} />
            Privacy &amp; data
            {showPolicy ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </span>
        </button>
        <button
          type="button"
          {...(television ? { 'data-tv-focus': true, 'data-focus-key': 'privacy-clear' } : {})}
          onClick={() => {
            setConfirming(true);
            setCleared(false);
          }}
          className={buttonClass}
        >
          <span className="flex items-center gap-2">
            <Trash2 className={cn('h-4 w-4', television ? 'text-signal' : 'text-flare')} />
            Clear local data
          </span>
        </button>
      </div>

      {showPolicy ? (
        <div
          id="reelhouse-privacy-policy"
          className={cn(
            'selectable leading-relaxed',
            television
              ? 'space-y-3.5 rounded-[16px] border border-white/[0.07] bg-night-950/55 p-3.5 text-[11.5px] text-ivory/56 xl:space-y-5 xl:rounded-[20px] xl:p-6 xl:text-[14px]'
              : 'space-y-4 rounded-lg border border-edge bg-void-900 p-4 text-[12px] text-ink-400',
          )}
        >
          <p className={television ? 'font-mono text-[10px] uppercase tracking-[0.13em] text-volt/80' : 'text-ink-200'}>
            Effective November 26, 2026 · Publisher: TotallyNoire
          </p>
          <div>
            <h3 className={cn('mb-1 font-medium', television ? 'text-ivory' : 'text-ink-100')}>Data stored on your device</h3>
            <p>
              Reelhouse stores your saved list, shelf state, watch progress, viewing journal, and
              preferences locally. The Windows desktop and Windows TV apps share this store. Android
              keeps its own store inside the app. Reelhouse has no account system or cloud library.
            </p>
          </div>
          <div>
            <h3 className={cn('mb-1 font-medium', television ? 'text-ivory' : 'text-ink-100')}>Network requests</h3>
            <p>
              Search text and title identifiers are sent to Cinemeta. Artwork requests go to Metahub
              or the artwork host named by the catalog. Source and subtitle lookups go to PlavioHD
              and StreamPlay’s Vidlink source; playback requests go to their stream hosts, Internet
              Archive, or configured providers. Those
              services can see your IP address and ordinary request metadata. Their own privacy terms
              apply to their handling of that information.
            </p>
          </div>
          <div>
            <h3 className={cn('mb-1 font-medium', television ? 'text-ivory' : 'text-ink-100')}>No advertising or analytics profile</h3>
            <p>
              Reelhouse contains no advertising SDK, analytics service, account tracker, or sale of
              personal information. No viewing journal is intentionally uploaded by the app.
            </p>
          </div>
          <div>
            <h3 className={cn('mb-1 font-medium', television ? 'text-ivory' : 'text-ink-100')}>Retention and deletion</h3>
            <p>
              Local viewing data remains until you clear it or remove the app data. “Clear local data”
              deletes the saved list, shelf, progress, journal, and preferences from this device’s
              Reelhouse store. Android cloud backup excludes these records; device-to-device transfer
              may carry them. Provider configuration files and downloaded installers are separate
              files you control.
            </p>
          </div>
          <div>
            <h3 className={cn('mb-1 font-medium', television ? 'text-ivory' : 'text-ink-100')}>Policy changes</h3>
            <p>Any policy update will carry a new effective date.</p>
          </div>
        </div>
      ) : null}

      {confirming ? (
        <div className={cn(television ? 'rounded-[16px] border border-signal/30 bg-signal/[0.07] p-3.5 xl:p-5' : 'rounded-lg border border-flare/35 bg-flare/8 p-4')}>
          <p className={cn(television ? 'text-[11.5px] text-ivory/85 xl:text-[14px]' : 'text-[12px] text-ink-200')}>
            Delete your saved list, shelf, progress, journal, and preferences on this device?
          </p>
          <div className="mt-3 flex flex-wrap gap-3">
            <button
              type="button"
              {...(television ? { 'data-tv-focus': true, 'data-focus-key': 'privacy-clear-confirm' } : {})}
              onClick={clearData}
              className={cn(buttonClass, television ? 'border-signal/50 text-signal' : 'border-flare/50 text-flare')}
            >
              Delete local data
            </button>
            <button
              type="button"
              {...(television ? { 'data-tv-focus': true, 'data-focus-key': 'privacy-clear-cancel' } : {})}
              onClick={() => setConfirming(false)}
              className={buttonClass}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
      {cleared ? (
        <p className={cn('text-[12px]', television ? 'text-volt' : 'text-jade')}>
          Local Reelhouse data has been cleared.
        </p>
      ) : null}
    </div>
  );
}
