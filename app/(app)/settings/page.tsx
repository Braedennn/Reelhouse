'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Server } from 'lucide-react';
import { fetchStatus } from '@/lib/api';
import { Badge, LiveDot } from '@/components/ui/badge';
import { PrivacyPanel } from '@/components/PrivacyPanel';
import { Switch } from '@/components/ui/switch';
import { usePrefs } from '@/lib/store';
import { cn } from '@/lib/utils';

const QUALITIES = ['auto', '2160p', '1080p', '720p', '480p'] as const;

export default function SettingsPage() {
  const [prefs, setPrefs] = usePrefs();
  const { data } = useQuery({ queryKey: ['status'], queryFn: fetchStatus });

  return (
    <div className="mx-auto max-w-3xl px-5 py-10">
      <h1 className="text-2xl font-bold tracking-tight text-ink-50">Settings</h1>
      <p className="mt-1 text-sm text-ink-500">
        Preferences are stored locally and apply immediately.
      </p>

      {/* ---------- Playback ---------- */}
      <section className="mt-8">
        <h2 className="eyebrow mb-3 flex items-center gap-2.5">
          <span className="h-3 w-0.5 rounded-full bg-gold shadow-[0_0_10px_rgba(245,181,68,0.6)]" />
          Playback
        </h2>
        <div className="space-y-2">
          <Switch
            label="Autoplay"
            hint="Start playing as soon as a title opens"
            checked={prefs.autoplay}
            onCheckedChange={(checked) => setPrefs({ autoplay: checked })}
          />
          <Switch
            label="Auto-next"
            hint="Roll into the next episode when one ends"
            checked={prefs.autoNext}
            onCheckedChange={(checked) => setPrefs({ autoNext: checked })}
          />
          <Switch
            label="Skip intro"
            hint="Jump past the opening credits automatically"
            checked={prefs.skipIntro}
            onCheckedChange={(checked) => setPrefs({ skipIntro: checked })}
          />
          <Switch
            label="Skip outro"
            hint="Jump past the closing credits automatically"
            checked={prefs.skipOutro}
            onCheckedChange={(checked) => setPrefs({ skipOutro: checked })}
          />
        </div>

        <div className="mt-4">
          <p className="mb-2 text-[12px] text-ink-400">Preferred quality</p>
          <div className="flex flex-wrap gap-1.5">
            {QUALITIES.map((quality) => (
              <button
                key={quality}
                type="button"
                onClick={() => setPrefs({ quality })}
                className={cn(
                  'press rounded-md border px-3 py-1.5 text-[12px] transition-all duration-300 ease-out-expo',
                  prefs.quality === quality
                    ? 'border-gold/60 bg-gold/12 text-gold shadow-[0_0_18px_-6px_rgba(245,181,68,0.55)]'
                    : 'border-edge bg-void-850 text-ink-300 hover:-translate-y-px hover:border-edge-hi hover:text-ink-100',
                )}
              >
                {quality === 'auto' ? 'Auto' : quality}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* ---------- Catalog ---------- */}
      <section className="mt-10">
        <h2 className="eyebrow mb-3 flex items-center gap-2.5">
          <span className="h-3 w-0.5 rounded-full bg-gold shadow-[0_0_10px_rgba(245,181,68,0.6)]" />
          Catalog
        </h2>
        <div className="rounded-lg border border-edge bg-void-850 p-4">
          <div className="flex items-center gap-3">
            {data?.catalog.configured ? (
              <CheckCircle2 className="h-5 w-5 shrink-0 text-jade" />
            ) : (
              <AlertTriangle className="h-5 w-5 shrink-0 text-gold" />
            )}
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-ink-100">
                {data?.catalog.configured ? 'Cinemeta is connected' : 'Catalog is offline'}
              </p>
              <p className="selectable mt-0.5 text-[11px] leading-relaxed text-ink-500">
                {data?.catalog.note ?? 'Metadata is served without an API key.'}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ---------- Providers ---------- */}
      <section className="mt-10">
        <h2 className="eyebrow mb-3 flex items-center gap-2.5">
          <span className="h-3 w-0.5 rounded-full bg-gold shadow-[0_0_10px_rgba(245,181,68,0.6)]" />
          Sources
        </h2>

        {data && data.providers.length === 0 ? (
          <div className="rounded-lg border border-edge bg-void-850 p-4">
            <p className="text-[13px] text-ink-200">No providers are loaded.</p>
            <p className="selectable mt-1 text-[11px] leading-relaxed text-ink-500">
              Create <code className="font-mono text-ink-300">providers.json</code> next to the app
              (or in the folder listed below) and describe a source. The app re-reads it every few
              seconds — no restart needed.
            </p>
          </div>
        ) : (
          <div className="overflow-hidden rounded-lg border border-edge">
            {(data?.providers ?? []).map((provider, index) => (
              <div
                key={provider.id}
                className={cn(
                  'group/provider flex items-center gap-3 px-4 py-3 transition-colors duration-300 hover:bg-void-800',
                  index < (data?.providers.length ?? 0) - 1 && 'border-b border-edge',
                )}
              >
                <LiveDot tone="jade" />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium text-ink-100">{provider.label}</p>
                  <p className="font-mono text-[10px] text-ink-500">{provider.id}</p>
                </div>
                {provider.kinds.map((kind) => (
                  <Badge key={kind} tone="outline">
                    {kind}
                  </Badge>
                ))}
                <Badge tone={provider.source === 'builtin' ? 'gold' : 'neutral'}>
                  {provider.source === 'builtin' ? 'built-in' : 'from file'}
                </Badge>
                <Badge tone="neutral">priority {provider.priority}</Badge>
              </div>
            ))}
          </div>
        )}

        {data && data.providerErrors.length > 0 ? (
          <div className="mt-3 space-y-1.5">
            {data.providerErrors.map((problem) => (
              <div
                key={`${problem.file}-${problem.message}`}
                className="flex items-start gap-2 rounded-lg border border-flare/35 bg-flare/8 px-3 py-2"
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-flare" />
                <p className="selectable text-[11px] leading-relaxed text-ink-200">
                  <span className="font-mono text-ink-300">{problem.file}</span> — {problem.message}
                </p>
              </div>
            ))}
          </div>
        ) : null}

        </section>

      <section className="mt-10">
        <h2 className="eyebrow mb-3 flex items-center gap-2.5">
          <span className="h-3 w-0.5 rounded-full bg-gold shadow-[0_0_10px_rgba(245,181,68,0.6)]" />
          Privacy
        </h2>
        <PrivacyPanel />
      </section>

      <p className="mt-10 flex items-center gap-2 text-[11px] text-ink-500">
        <Server className="h-3.5 w-3.5" />
        Reelhouse {data?.version ?? ''}
      </p>
    </div>
  );
}
