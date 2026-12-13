import { describe, expect, it } from 'vitest';
import { type BannerContext, bannerModels, renderBanner } from './banner.js';

const PLAIN = { colour: false, width: 100 };

const WITH_EVERYTHING: BannerContext = {
  version: '0.1.0',
  models: { kind: 'set', provider: 'openrouter', models: { analyser: 'anthropic/claude-haiku-4.5', coder: 'anthropic/claude-sonnet-5.5' } },
  server: { name: 'orders', dir: '~/demo/servers/orders', latestReports: ['2026-12-13-adapt.json', '2026-12-13-spec.json'] },
};

const WITH_NOTHING: BannerContext = { version: '0.1.0', models: { kind: 'none' } };

describe('renderBanner', () => {
  it('renderBanner_modelAndServerFolder_showsTheWordmarkThenTheContext', () => {
    expect(renderBanner(WITH_EVERYTHING, PLAIN)).toMatchInlineSnapshot(`
      " self-maintaining
       ███╗   ███╗ ██████╗██████╗
       ████╗ ████║██╔════╝██╔══██╗
       ██╔████╔██║██║     ██████╔╝
       ██║╚██╔╝██║██║     ██╔═══╝
       ██║ ╚═╝ ██║╚██████╗██║
       ╚═╝     ╚═╝ ╚═════╝╚═╝

       self-maintaining-mcp 0.1.0
       models  openrouter · analyser anthropic/claude-haiku-4.5 · coder anthropic/claude-sonnet-5.5
       server  orders ~/demo/servers/orders · latest 2026-12-13-adapt.json, 2026-12-13-spec.json
       /help commands · /server <dir> folder · /exit leave"
    `);
  });

  it('renderBanner_noModelNoServerFolder_saysWhatStillRunsAndHowToPickAFolder', () => {
    const lines = renderBanner(WITH_NOTHING, PLAIN).split('\n');

    expect(lines.slice(-4)).toEqual([
      ' self-maintaining-mcp 0.1.0',
      ' models  no model set: only --rules-only and model-free commands will run',
      ' server  none: /server <dir>',
      ' /help commands · /server <dir> folder · /exit leave',
    ]);
  });

  it('renderBanner_serverFolderWithoutReports_saysSo', () => {
    const context = { ...WITH_EVERYTHING, server: { name: 'orders', dir: '~/demo/servers/orders', latestReports: [] } };

    expect(renderBanner(context, PLAIN)).toContain(' server  orders ~/demo/servers/orders · no reports yet');
  });

  it('renderBanner_claudeCodeProvider_namesItAndItsModels', () => {
    const context: BannerContext = { version: '0.1.0', models: { kind: 'set', provider: 'claude-code', models: { analyser: 'sonnet' } } };

    expect(renderBanner(context, PLAIN)).toContain(' models  claude-code · analyser sonnet');
  });

  it('renderBanner_longLines_areCutToTheWidth', () => {
    const lines = renderBanner(WITH_EVERYTHING, { colour: false, width: 70 }).split('\n');

    expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(70);
    const models = lines.find((line) => line.startsWith(' models'));
    expect(models).toHaveLength(70);
    expect(models).toMatch(/^ models {2}openrouter · analyser anthropic\/claude-haiku-4\.5 · coder .*…$/);
  });

  it.each([[WITH_EVERYTHING, 'self-maintaining-mcp 0.1.0 · openrouter · orders · /help'], [WITH_NOTHING, 'self-maintaining-mcp 0.1.0 · no model · no server folder · /help']])(
    'renderBanner_narrowTerminal_isOneLine',
    (context, line) => {
      expect(renderBanner(context, { colour: false, width: 59 })).toBe(line);
    },
  );

  it('renderBanner_withColour_coloursTheWordmark', () => {
    expect(renderBanner(WITH_EVERYTHING, { colour: true, width: 100 })).toContain('\u001b[36m');
  });
});

describe('bannerModels', () => {
  it('bannerModels_modelSet_givesTheProviderAndEveryModelButEmbeddings', () => {
    const env = { OPENROUTER_API_KEY: 'fake-key', ADAPT_MODEL_ANALYSER: 'a/analyser', ADAPT_MODEL_CODER: 'a/coder', ADAPT_MODEL_EMBEDDING: 'a/embed' };

    expect(bannerModels(env)).toEqual({ kind: 'set', provider: 'openrouter', models: { analyser: 'a/analyser', coder: 'a/coder' } });
  });

  it('bannerModels_nothingSet_isNone', () => {
    expect(bannerModels({})).toEqual({ kind: 'none' });
  });

  it('bannerModels_neverReturnsTheKey', () => {
    expect(JSON.stringify(bannerModels({ OPENROUTER_API_KEY: 'fake-key', ADAPT_MODEL_ANALYSER: 'a/analyser' }))).not.toContain('fake-key');
  });

  it('bannerModels_invalidProvider_isNone', () => {
    expect(bannerModels({ ADAPT_MODEL_PROVIDER: 'nope' })).toEqual({ kind: 'none' });
  });
});
