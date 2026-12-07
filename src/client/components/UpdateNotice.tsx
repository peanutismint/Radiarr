import { Check, Copy, Download, ExternalLink, RefreshCw, RotateCw, Sparkles, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { UpdateStatus } from '../../shared/types.ts';
import { useUpdateStatus } from '../hooks/useUpdateStatus.ts';

const WATCHTOWER_URL = 'https://github.com/nicholas-fedor/watchtower';

function openLink(url: string) {
  if (window.radiarrDesktop?.openExternal) {
    void window.radiarrDesktop.openExternal(url);
  } else {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

/** The small "Radiarr 0.8.4 · Check for updates" line under the Settings title. */
export function VersionLine() {
  const { status, checking, recheck } = useUpdateStatus();
  const [checkedByUser, setCheckedByUser] = useState(false);

  let result: string | null = null;
  if (checkedByUser && !checking && status) {
    if (status.error && !status.latestVersion) result = 'Couldn’t reach GitHub, try again later';
    else if (!status.available) result = 'You’re up to date';
  }

  return (
    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
      {status && <span>Radiarr {status.currentVersion}</span>}
      <button
        type="button"
        onClick={() => {
          setCheckedByUser(true);
          void recheck();
        }}
        disabled={checking}
        className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer disabled:opacity-60 disabled:cursor-default"
      >
        <RefreshCw className={`w-3 h-3 ${checking ? 'animate-spin' : ''}`} />
        {checking ? 'Checking…' : 'Check for updates'}
      </button>
      {result && <span>{result}</span>}
    </div>
  );
}

function CommandBlock({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-start gap-2 rounded-lg bg-zinc-900 dark:bg-black/60 px-3 py-2">
      <code className="flex-1 text-[11px] leading-relaxed text-zinc-100 whitespace-pre-wrap break-all font-mono">
        {command}
      </code>
      <button
        type="button"
        onClick={() => {
          try {
            void navigator.clipboard.writeText(command);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          } catch {
            // Clipboard unavailable: the text can still be selected by hand.
          }
        }}
        className="shrink-0 p-1 rounded text-zinc-400 hover:text-white cursor-pointer"
        title="Copy"
      >
        {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
      </button>
    </div>
  );
}

function DesktopUpdate({ status }: { status: UpdateStatus }) {
  const desktop = window.radiarrDesktop;
  const [capability, setCapability] = useState<{
    canSelfUpdate: boolean;
    reason: string | null;
    downloaded: boolean;
  } | null>(null);
  const [phase, setPhase] = useState<'idle' | 'downloading' | 'ready' | 'error'>('idle');
  const [percent, setPercent] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!desktop?.getUpdateCapability) {
      // A desktop app from before in-app updates: only the download link works.
      setCapability({ canSelfUpdate: false, reason: null, downloaded: false });
      return;
    }
    void desktop.getUpdateCapability().then((c) => {
      setCapability(c);
      if (c.downloaded) setPhase('ready');
    });
  }, [desktop]);

  useEffect(() => {
    if (!desktop?.onUpdateProgress) return;
    return desktop.onUpdateProgress((p) => setPercent(p));
  }, [desktop]);

  const download = async () => {
    if (!desktop?.downloadUpdate) return;
    setPhase('downloading');
    setPercent(0);
    setError(null);
    const result = await desktop.downloadUpdate();
    if (result.ok) {
      setPhase('ready');
    } else {
      setPhase('error');
      setError(result.error || 'The download didn’t finish.');
    }
  };

  const downloadPage = (
    <button
      type="button"
      onClick={() => status.releaseUrl && openLink(status.releaseUrl)}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
    >
      <ExternalLink className="w-3.5 h-3.5" />
      Download page
    </button>
  );

  if (!capability) return null;

  if (!capability.canSelfUpdate) {
    return (
      <div className="space-y-2">
        <p className="text-xs text-zinc-600 dark:text-zinc-300">
          {capability.reason ? `${capability.reason}. ` : ''}Download the new version from GitHub and
          install it over this one. Your stations and settings are kept.
        </p>
        {downloadPage}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {phase === 'idle' && (
        <button
          type="button"
          onClick={() => void download()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          Download update
        </button>
      )}
      {phase === 'downloading' && (
        <div className="space-y-1.5 max-w-xs">
          <div className="text-xs text-zinc-600 dark:text-zinc-300">Downloading… {percent}%</div>
          <div className="h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
            <div className="h-full bg-indigo-500 transition-all" style={{ width: `${percent}%` }} />
          </div>
        </div>
      )}
      {phase === 'ready' && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void desktop?.installUpdate?.()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium cursor-pointer"
          >
            <RotateCw className="w-3.5 h-3.5" />
            Restart to update
          </button>
          <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
            Or carry on: it installs next time Radiarr quits.
          </span>
        </div>
      )}
      {phase === 'error' && (
        <div className="space-y-2">
          <p className="text-xs text-zinc-600 dark:text-zinc-300">
            The update couldn’t be downloaded ({error}). You can try again, or get it from the
            download page.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void download()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Try again
            </button>
            {downloadPage}
          </div>
        </div>
      )}
    </div>
  );
}

function ServerInstructions({ status }: { status: UpdateStatus }) {
  if (status.installType === 'docker-image') {
    return (
      <div className="space-y-2">
        <p className="text-xs text-zinc-600 dark:text-zinc-300">
          In the folder with your <code>docker-compose.yml</code>, run:
        </p>
        <CommandBlock command="docker compose pull && docker compose up -d" />
        <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
          Your stations and settings live in the config folder and are kept. To have updates
          installed for you, add{' '}
          <button
            type="button"
            onClick={() => openLink(WATCHTOWER_URL)}
            className="text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
          >
            Watchtower
          </button>{' '}
          to your server.
        </p>
      </div>
    );
  }
  if (status.installType === 'docker-source') {
    return (
      <div className="space-y-2">
        <p className="text-xs text-zinc-600 dark:text-zinc-300">
          This copy is built from the source code. In your Radiarr folder, run:
        </p>
        <CommandBlock command="git pull && docker compose up -d --build" />
        <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
          Your stations and settings live in the config folder and are kept.
        </p>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <p className="text-xs text-zinc-600 dark:text-zinc-300">
        In your Radiarr folder, run this, then restart Radiarr:
      </p>
      <CommandBlock command="git pull && npm install" />
    </div>
  );
}

/** The fuller "Radiarr x.y.z is available" card, shown only inside Settings. */
export function UpdateCard() {
  const { status, showNotice, dismiss } = useUpdateStatus();
  if (!status || !showNotice || !status.latestVersion) return null;

  // GitHub release notes are Markdown; show them as plain, readable text.
  const notes = status.releaseNotes
    ?.replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*]\s+/gm, '• ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .trim();
  const published = status.publishedAt
    ? new Date(status.publishedAt).toLocaleDateString(undefined, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : null;

  return (
    <section className="relative rounded-2xl border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50/60 dark:bg-indigo-500/[0.07] p-4 sm:p-5 space-y-3">
      <button
        type="button"
        onClick={dismiss}
        className="absolute top-3 right-3 p-1 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
        title="Hide until the next version"
      >
        <X className="w-4 h-4" />
      </button>
      <div className="flex items-start gap-3 pr-8">
        <div className="p-2 rounded-xl bg-indigo-600/10 text-indigo-600 dark:text-indigo-400 shrink-0">
          <Sparkles className="w-4 h-4" />
        </div>
        <div>
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Radiarr {status.latestVersion} is available
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            {published ? `Released ${published} · ` : ''}you have {status.currentVersion}
          </p>
        </div>
      </div>

      {status.installType === 'desktop' ? (
        <DesktopUpdate status={status} />
      ) : (
        <ServerInstructions status={status} />
      )}

      {(notes || status.releaseUrl) && (
        <details className="group">
          <summary className="text-xs font-medium text-zinc-600 dark:text-zinc-300 cursor-pointer select-none">
            What’s new
          </summary>
          {notes && (
            <div className="mt-2 max-h-48 overflow-y-auto text-[11px] leading-relaxed text-zinc-600 dark:text-zinc-400 whitespace-pre-wrap">
              {notes}
            </div>
          )}
          {status.releaseUrl && (
            <button
              type="button"
              onClick={() => openLink(status.releaseUrl!)}
              className="mt-2 inline-flex items-center gap-1 text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
            >
              Full release notes <ExternalLink className="w-3 h-3" />
            </button>
          )}
        </details>
      )}
    </section>
  );
}
