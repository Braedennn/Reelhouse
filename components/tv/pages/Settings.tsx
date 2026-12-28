'use client';

// The TV settings room: a compact read-out of the current projection setup,
// then large tactile controls for playback, catalog, sources and privacy.
// Every control is reachable with the D-pad and applies immediately.

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Clapperboard,
  MonitorPlay,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import { fetchStatus } from '@/lib/api';
import { PrivacyPanel } from '@/components/PrivacyPanel';
import { Switch } from '@/components/ui/switch';
import { tvFocus } from '@/components/tv/TvShell';
import { usePrefs } from '@/lib/store';
import { cn } from '@/lib/utils';

const QUALITIES = ['auto', '2160p', '1080p', '720p', '480p'] as const;

function SectionHeading({
  title,
  note,
  icon,
}: {
  readonly title: string;
  readonly note: string;
  readonly icon: React.ReactNode;
}) {
  return (
    <div className="mb-4 flex items-end gap-3 xl:mb-5 xl:gap-4">
      <span className="mb-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-[11px] border border-white/[0.08] bg-white/[0.03] text-volt xl:h-10 xl:w-10 xl:rounded-[13px]">
        {icon}
      </span>
      <div>
        <h2 className="font-display text-[20px] font-semibold leading-none tracking-[-0.03em] text-ivory xl:text-[26px]">{title}</h2>
        <p className="mt-1 text-[10.5px] text-ivory/38 xl:mt-1.5 xl:text-[12px]">{note}</p>
      </div>
      <span className="tv-hairline mb-1.5 ml-1 hidden h-px flex-1 sm:block xl:mb-2 xl:ml-2" />
    </div>
  );
}

function OptionPill({
  active,
  onClick,
  focusKey,
  children,
}: {
  readonly active: boolean;
  readonly onClick: () => void;
  readonly focusKey: string;
  readonly children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      data-tv-focus
      data-focus-key={focusKey}
      onClick={onClick}
      className={cn(
        tvFocus('h-9 rounded-full border px-4 font-display text-[11px] font-semibold focus:scale-[1.04] xl:h-11 xl:px-5 xl:text-[13px]'),
        active
          ? 'border-volt/60 bg-[#2C1F26] text-volt shadow-[inset_0_0_0_1px_rgba(215,183,122,0.12)]'
          : 'border-white/[0.08] bg-white/[0.02] text-ivory/45 hover:border-white/18 hover:bg-white/[0.04] hover:text-ivory',
      )}
    >
      {children}
    </button>
  );
}

export function TvSettingsPage() {
  const [prefs, setPrefs] = usePrefs();
  const { data } = useQuery({ queryKey: ['status'], queryFn: fetchStatus });

  const setup = [
    { label: 'Quality', value: prefs.quality === 'auto' ? 'Auto' : prefs.quality },
    { label: 'Picture', value: prefs.fit === 'contain' ? 'Fit' : 'Fill' },
    { label: 'Autoplay', value: prefs.autoplay ? 'On' : 'Off' },
  ];

  return (
    <div className="relative min-h-full overflow-clip px-8 pb-10 pt-7 xl:px-12 xl:pb-16 xl:pt-10">
      <div className="tv-grid pointer-events-none absolute inset-0 opacity-70" />
      <div className="pointer-events-none absolute -right-28 top-0 h-[400px] w-[400px] rounded-full bg-signal/[0.12] blur-[100px]" />

      <header className="relative flex items-end justify-between gap-5">
        <div className="max-w-[520px]">
          <p className="tv-kicker flex items-center gap-2 text-volt">
            <span className="h-1 w-1 rounded-full bg-volt" />
            The projection booth
          </p>
          <h1 className="tv-editorial mt-2 text-[42px] leading-[0.9] text-ivory xl:mt-3 xl:text-[76px] xl:leading-[0.88]">
            Tune <span className="italic text-volt/90">the room.</span>
          </h1>
          <p className="mt-2.5 max-w-[490px] text-[11.5px] leading-[1.55] text-ivory/46 xl:mt-5 xl:max-w-xl xl:text-[15px] xl:leading-[1.65]">
            Playback, picture shape and privacy. Everything here is stored on this device and takes effect the next time you press play.
          </p>
        </div>

        <div className="w-[215px] shrink-0 rounded-[18px] border border-white/[0.08] bg-night-900/65 p-3 xl:w-[350px] xl:rounded-[24px] xl:p-5">
          <div className="mb-2.5 flex items-center justify-between xl:mb-4">
            <p className="tv-kicker text-ivory/34">Current setup</p>
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-volt" />
          </div>
          <div className="space-y-1.5 xl:space-y-3">
            {setup.map((item) => (
              <div key={item.label} className="flex items-center justify-between gap-3 border-b border-white/[0.05] pb-1.5 last:border-0 last:pb-0 xl:gap-4 xl:pb-3">
                <span className="font-display text-[7.5px] font-medium uppercase tracking-[0.11em] text-ivory/34 xl:text-[9px] xl:tracking-[0.14em]">{item.label}</span>
                <span className="font-display text-[11px] font-semibold text-ivory xl:text-[14px]">{item.value}</span>
              </div>
            ))}
          </div>
        </div>
      </header>

      {/* ---------- Playback ---------- */}
      <section className="relative mt-7 xl:mt-11">
        <SectionHeading
          title="Playback"
          note="How the projector behaves when a title starts"
          icon={<MonitorPlay className="h-[18px] w-[18px]" strokeWidth={1.8} />}
        />

        <div className="grid grid-cols-2 gap-2 xl:gap-3">
          <Switch
            variant="tv"
            label="Autoplay"
            hint="Start playing as soon as a source is ready"
            checked={prefs.autoplay}
            onCheckedChange={(checked) => setPrefs({ autoplay: checked })}
            focusKey="setting-autoplay"
          />
          <Switch
            variant="tv"
            label="Auto-next"
            hint="Roll into the next episode when one ends"
            checked={prefs.autoNext}
            onCheckedChange={(checked) => setPrefs({ autoNext: checked })}
            focusKey="setting-autonext"
          />
          <Switch
            variant="tv"
            label="Skip intro"
            hint="Jump past the opening credits automatically"
            checked={prefs.skipIntro}
            onCheckedChange={(checked) => setPrefs({ skipIntro: checked })}
            focusKey="setting-skipintro"
          />
          <Switch
            variant="tv"
            label="Skip outro"
            hint="Jump past the closing credits automatically"
            checked={prefs.skipOutro}
            onCheckedChange={(checked) => setPrefs({ skipOutro: checked })}
            focusKey="setting-skipoutro"
          />
        </div>

        <div className="mt-3 grid grid-cols-2 gap-3 xl:mt-4 xl:gap-4">
          <div className="rounded-[18px] border border-white/[0.08] bg-night-900/55 p-4 xl:rounded-[24px] xl:p-5">
            <div className="mb-3 flex items-center gap-2.5 xl:mb-4 xl:gap-3">
              <SlidersHorizontal className="h-3.5 w-3.5 text-volt xl:h-4 xl:w-4" strokeWidth={1.8} />
              <div>
                <p className="font-display text-[13px] font-semibold text-ivory xl:text-[15px]">Preferred quality</p>
                <p className="mt-0.5 hidden text-[10px] text-ivory/34 sm:block xl:text-[11.5px] xl:text-ivory/38">Auto picks the fastest English source first.</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5 xl:gap-2.5">
              {QUALITIES.map((quality) => (
                <OptionPill
                  key={quality}
                  active={prefs.quality === quality}
                  onClick={() => setPrefs({ quality })}
                  focusKey={`quality-${quality}`}
                >
                  {quality === 'auto' ? 'Auto' : quality}
                </OptionPill>
              ))}
            </div>
          </div>

          <div className="rounded-[18px] border border-white/[0.08] bg-night-900/55 p-4 xl:rounded-[24px] xl:p-5">
            <div className="mb-3 flex items-center gap-2.5 xl:mb-4 xl:gap-3">
              <Clapperboard className="h-3.5 w-3.5 text-volt xl:h-4 xl:w-4" strokeWidth={1.8} />
              <div>
                <p className="font-display text-[13px] font-semibold text-ivory xl:text-[15px]">Picture fit</p>
                <p className="mt-0.5 hidden text-[10px] text-ivory/34 sm:block xl:text-[11.5px] xl:text-ivory/38">Fit preserves every edge; Fill crops to the screen.</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5 xl:gap-2.5">
              {(['contain', 'cover'] as const).map((option) => (
                <OptionPill
                  key={option}
                  active={prefs.fit === option}
                  onClick={() => setPrefs({ fit: option })}
                  focusKey={`fit-${option}`}
                >
                  {option === 'contain' ? 'Fit · letterboxed' : 'Fill · edge to edge'}
                </OptionPill>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ---------- Connections ---------- */}
      <section className="relative mt-8 xl:mt-12">
        <SectionHeading
          title="Connections"
          note="The catalog and the sources feeding the screen"
          icon={<Clapperboard className="h-[15px] w-[15px] xl:h-[18px] xl:w-[18px]" strokeWidth={1.8} />}
        />

        <div className="grid gap-4 xl:grid-cols-[0.9fr_1.1fr]">
          <div className="relative overflow-hidden rounded-[20px] border border-white/[0.08] bg-night-900/55 p-4 xl:rounded-[24px] xl:p-6">
            <div className="pointer-events-none absolute -right-16 -top-16 h-44 w-44 rounded-full bg-volt/[0.07] blur-3xl" />
            <div className="relative flex items-start gap-4">
              <span
                className={cn(
                  'grid h-12 w-12 shrink-0 place-items-center rounded-[16px] border',
                  data?.catalog.configured
                    ? 'border-volt/25 bg-volt/[0.08] text-volt'
                    : 'border-signal/25 bg-signal/[0.08] text-signal',
                )}
              >
                {data?.catalog.configured ? (
                  <CheckCircle2 className="h-5 w-5" strokeWidth={1.8} />
                ) : (
                  <AlertTriangle className="h-5 w-5" strokeWidth={1.8} />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="tv-kicker text-ivory/36">Catalog</p>
                <p className="mt-2 font-display text-[20px] font-semibold tracking-[-0.02em] text-ivory">
                  {data?.catalog.configured ? 'Cinemeta is on air' : 'Catalog is offline'}
                </p>
                <p className="selectable mt-2 text-[12.5px] leading-relaxed text-ivory/45">
                  {data?.catalog.note ?? 'Metadata is served without an API key.'}
                </p>
                <div className="mt-5 flex flex-wrap items-center gap-2">
                  <span className="rounded-full border border-volt/25 bg-volt/[0.07] px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.14em] text-volt">
                    {data?.catalog.provider ?? 'Cinemeta'}
                  </span>
                  <span className="rounded-full border border-white/[0.09] px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.14em] text-ivory/40">
                    {data?.catalog.configured ? 'Connected' : 'Waiting'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="overflow-hidden rounded-[24px] border border-white/[0.09] bg-night-900/65">
            <div className="flex items-center justify-between border-b border-white/[0.07] px-6 py-4">
              <p className="tv-kicker text-ivory/36">Streaming sources</p>
              <span className="font-mono text-[9px] uppercase tracking-[0.14em] text-ivory/32">
                {data?.providers.length ?? 0} active
              </span>
            </div>
            {(data?.providers ?? []).map((provider, index, providers) => (
              <div
                key={provider.id}
                className={cn(
                  'flex items-center gap-4 px-6 py-4',
                  index < providers.length - 1 && 'border-b border-white/[0.06]',
                )}
              >
                <span className="relative flex h-2.5 w-2.5 shrink-0">
                  <span className="absolute inset-0 animate-ping rounded-full bg-volt/45" />
                  <span className="relative h-2.5 w-2.5 rounded-full bg-volt" />
                </span>
                <p className="min-w-0 flex-1 truncate font-display text-[15px] font-semibold text-ivory/90">
                  {provider.label}
                </p>
                <div className="hidden items-center gap-1.5 sm:flex">
                  {provider.kinds.map((kind) => (
                    <span
                      key={kind}
                      className="rounded-full border border-white/[0.09] px-2.5 py-1 font-mono text-[9px] uppercase tracking-[0.12em] text-ivory/42"
                    >
                      {kind}
                    </span>
                  ))}
                </div>
                <span className="rounded-full bg-white/[0.045] px-2.5 py-1 font-mono text-[9px] uppercase tracking-[0.12em] text-ivory/38">
                  P{provider.priority}
                </span>
              </div>
            ))}
            {!data || data.providers.length === 0 ? (
              <p className="px-6 py-7 text-[13px] text-ivory/40">No source providers are loaded.</p>
            ) : null}
          </div>
        </div>
      </section>

      {/* ---------- Privacy ---------- */}
      <section className="relative mt-8 xl:mt-12">
        <SectionHeading
          title="Privacy & data"
          note="What stays in this room, and how to clear it"
          icon={<ShieldCheck className="h-[15px] w-[15px] xl:h-[18px] xl:w-[18px]" strokeWidth={1.8} />}
        />
        <div className="rounded-[20px] border border-white/[0.08] bg-night-900/45 p-3.5 xl:rounded-[24px] xl:p-5">
          <PrivacyPanel television focusClassName={tvFocus()} />
        </div>
      </section>

      <footer className="relative mt-8 flex items-center gap-4 xl:mt-12">
        <span className="tv-hairline h-px flex-1" />
        <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-ivory/30">
          Reelhouse TV {data?.version ? `· v${data.version}` : ''}
        </p>
        <span className="tv-hairline h-px flex-1" />
      </footer>
    </div>
  );
}
