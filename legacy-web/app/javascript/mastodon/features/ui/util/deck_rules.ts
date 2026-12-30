const imageTimelineRuleTypes = [
  'expandContentWarnings',
  'showGallery',
  'stackImages',
  'keepPostsRendered',
  'removeHideButtons',
  'removeAltLabels',
  'hidePostText',
  'removeArticle',
  'fetchOurtAI',
] as const;

export const deckRuleTypes = [
  ...imageTimelineRuleTypes,
  'hideHashtagBar',
  'hideActionBar',
  'showAllAttachments',
] as const;

export type DeckRuleType = (typeof deckRuleTypes)[number];
export type DeckRuleScope = 'source' | 'split' | `split:${number}`;

export interface DeckRule {
  type: DeckRuleType;
  accounts: string[];
}

export interface DeckPostDisplay {
  expandContentWarnings?: boolean;
  showGallery?: boolean;
  showAllAttachments?: boolean;
  stackImages?: boolean;
  keepPostsRendered?: boolean;
  hidePostText?: boolean;
  hideHashtagBar?: boolean;
  hideActionBar?: boolean;
}

export interface DeckPostPresentation extends DeckPostDisplay {
  hideMediaButtons?: boolean;
  hideAltLabels?: boolean;
  hidePost?: boolean;
  ourtImageId?: string;
}

interface PostContent {
  account: string;
  contentHtml: string;
  hasGallery: boolean;
}

export function defaultDeckRule(type: DeckRuleType): DeckRule {
  return { type, accounts: [] };
}

export const imageTimelineRules = () =>
  imageTimelineRuleTypes.map(defaultDeckRule);

// These were previously enabled together by the expanded hashtag context.
// Keep them available as independent display options.
export const expandedImageRules = () =>
  (
    [
      'expandContentWarnings',
      'showGallery',
      'stackImages',
      'keepPostsRendered',
    ] as const
  ).map(defaultDeckRule);

export const authorAndImageRuleTypes = [
  'showGallery',
  'removeHideButtons',
  'removeAltLabels',
  'hidePostText',
  'removeArticle',
  'fetchOurtAI',
  'hideHashtagBar',
  'hideActionBar',
] as const satisfies readonly DeckRuleType[];

export function setDeckRulesEnabled(
  rules: DeckRule[],
  types: readonly DeckRuleType[],
  enabled: boolean,
): DeckRule[] {
  const next = rules.filter((rule) => !types.includes(rule.type));
  if (enabled) {
    for (const type of types) {
      const index = next.findIndex(
        (rule) =>
          deckRuleTypes.indexOf(rule.type) > deckRuleTypes.indexOf(type),
      );
      next.splice(index < 0 ? next.length : index, 0, defaultDeckRule(type));
    }
  }
  return next;
}

export function normalizeDeckRules(value: unknown): DeckRule[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) => {
    if (
      !item ||
      typeof item !== 'object' ||
      !('type' in item) ||
      !deckRuleTypes.includes(item.type as DeckRuleType)
    )
      return [];
    const rule = defaultDeckRule(item.type as DeckRuleType);
    if ('accounts' in item && Array.isArray(item.accounts)) {
      rule.accounts = item.accounts.filter(
        (account): account is string =>
          typeof account === 'string' && !!account.trim(),
      );
    }
    return [rule];
  });
}

function accountMatches(accounts: string[], account: string) {
  const normalize = (name: string) =>
    name.trim().replace(/^@/, '').toLowerCase();
  return (
    accounts.length === 0 ||
    accounts.some((name) => normalize(name) === normalize(account))
  );
}

export function findOurtImageId(html: string) {
  const template = document.createElement('template');
  template.innerHTML = html;
  for (const anchor of template.content.querySelectorAll('a[href]')) {
    const href = anchor.getAttribute('href');
    const match = href?.match(
      /^https:\/\/ourt-ai\.work\/image\/([\w-]+)(?:[/?#].*)?$/,
    );
    if (match?.[1]) return match[1];
  }
  return undefined;
}

type RuleHandler = (
  rule: DeckRule,
  post: PostContent,
  presentation: DeckPostPresentation,
) => void;

// Additional handlers can be registered here, with the rule ID and options
// saved in web_settings. Only the view is changed; the shared post remains intact.
const ruleHandlers: Record<DeckRuleType, RuleHandler> = {
  expandContentWarnings: (_, __, presentation) => {
    presentation.expandContentWarnings = true;
  },
  showGallery: (_, __, presentation) => {
    presentation.showGallery = true;
  },
  showAllAttachments: (_, __, presentation) => {
    presentation.showAllAttachments = true;
  },
  stackImages: (_, __, presentation) => {
    presentation.stackImages = true;
  },
  keepPostsRendered: (_, __, presentation) => {
    presentation.keepPostsRendered = true;
  },
  hideHashtagBar: (_, __, presentation) => {
    presentation.hideHashtagBar = true;
  },
  hideActionBar: (_, __, presentation) => {
    presentation.hideActionBar = true;
  },
  removeHideButtons: (_, __, presentation) => {
    presentation.hideMediaButtons = true;
  },
  removeAltLabels: (_, __, presentation) => {
    presentation.hideAltLabels = true;
  },
  hidePostText: (_, __, presentation) => {
    presentation.hidePostText = true;
  },
  removeArticle: (_, post, presentation) => {
    if (!post.hasGallery && !findOurtImageId(post.contentHtml))
      presentation.hidePost = true;
  },
  fetchOurtAI: (_, post, presentation) => {
    if (!post.hasGallery)
      presentation.ourtImageId = findOurtImageId(post.contentHtml);
  },
};

export function evaluateDeckRules(
  rules: DeckRule[],
  post: PostContent,
): DeckPostPresentation {
  const presentation: DeckPostPresentation = {};
  for (const rule of rules) {
    if (accountMatches(rule.accounts, post.account))
      ruleHandlers[rule.type](rule, post, presentation);
    if (presentation.hidePost) break;
  }
  return presentation;
}
