import { InvalidAgentConfig, loadAgentConfig } from '../../shared/index.js';
import { WORDMARK, WORDMARK_CAPTION } from './banner-art.js';
import { cutToWidth, type Palette, paletteFor, type TerminalOptions } from './terminal.js';

export type BannerModels =
  | { readonly kind: 'set'; readonly provider: string; readonly models: Readonly<Record<string, string>> }
  | { readonly kind: 'none' };

export type BannerServer = {
  readonly name: string;
  readonly dir: string;  // as the person would type it, with ~ for the home folder
  readonly latestReports: readonly string[];
};

export type BannerContext = { readonly version: string; readonly models: BannerModels; readonly server?: BannerServer };

// Below this, the wordmark and the context lines don't fit: the banner is one line.
export const NARROW_COLUMNS = 60;

const INDENT = ' ';
const PRODUCT = 'self-maintaining-mcp';

/** The provider and models the commands would use, from the environment. Never a key. None when they aren't set up. */
export function bannerModels(env: Readonly<Record<string, string | undefined>>): BannerModels {
  try {
    const { provider, models } = loadAgentConfig({ ...env });
    const chat = Object.entries(models).flatMap(([role, model]) => (role === 'embedding' || model === undefined ? [] : [[role, model] as const]));
    return { kind: 'set', provider, models: Object.fromEntries(chat) };
  } catch (error) {
    if (error instanceof InvalidAgentConfig) return { kind: 'none' };
    throw error;
  }
}

// A labelled line whose value is cut to the width. Only the value is coloured, so the cut counts plain text.
function labelled(label: string, value: string, colour: (text: string) => string, options: TerminalOptions, palette: Palette): string {
  const prefix = `${INDENT}${label.padEnd(6)}  `;
  return `${palette.dim(prefix)}${colour(cutToWidth(value, prefix.length, options.width))}`;
}

function modelsLine(models: BannerModels, options: TerminalOptions, palette: Palette): string {
  if (models.kind === 'none') return labelled('models', 'no model set: only --rules-only and model-free commands will run', palette.yellow, options, palette);
  const list = Object.entries(models.models).map(([role, model]) => `${role} ${model}`);
  return labelled('models', [models.provider, ...list].join(' · '), (text) => text, options, palette);
}

function serverLine(server: BannerServer | undefined, options: TerminalOptions, palette: Palette): string {
  if (server === undefined) return labelled('server', 'none: /server <dir>', palette.cyan, options, palette);
  const reports = server.latestReports.length === 0 ? 'no reports yet' : `latest ${server.latestReports.join(', ')}`;
  return labelled('server', `${server.name} ${server.dir} · ${reports}`, (text) => text, options, palette);
}

const helpLine = (palette: Palette): string =>
  `${INDENT}${palette.cyan('/help')}${palette.dim(' commands · ')}${palette.cyan('/server <dir>')}${palette.dim(' folder · ')}${palette.cyan('/exit')}${palette.dim(' leave')}`;

function oneLine(context: BannerContext, palette: Palette): string {
  const model = context.models.kind === 'set' ? context.models.provider : 'no model';
  const parts = [`${PRODUCT} ${context.version}`, model, context.server?.name ?? 'no server folder', '/help'];
  return [palette.bold(parts[0] ?? ''), ...parts.slice(1, -1).map((part) => palette.dim(part)), palette.cyan('/help')].join(palette.dim(' · '));
}

/** What the shell shows when it opens: the wordmark, the version, the models, the server folder and how to get help. */
export function renderBanner(context: BannerContext, options: TerminalOptions): string {
  const palette = paletteFor(options);
  if (options.width < NARROW_COLUMNS) return oneLine(context, palette);
  return [
    `${INDENT}${palette.dim(WORDMARK_CAPTION)}`,
    ...WORDMARK.map((line) => `${INDENT}${palette.bold(palette.cyan(line))}`),
    '',
    `${INDENT}${palette.bold(PRODUCT)} ${palette.dim(context.version)}`,
    modelsLine(context.models, options, palette),
    serverLine(context.server, options, palette),
    helpLine(palette),
  ].join('\n');
}
