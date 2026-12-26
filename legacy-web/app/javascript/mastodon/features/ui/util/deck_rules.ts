export const deckRuleTypes = [
  'expandContentWarnings',
  'showGallery',
  'stackImages',
  'keepPostsRendered',
  'removeHideButtons',
  'removeAltLabels',
  'removeLongText',
  'removeArticle',
  'fetchOurtAI',
] as const;

export type DeckRuleType = (typeof deckRuleTypes)[number];
export type DeckRuleScope = 'source' | 'split' | `split:${number}`;

export interface DeckRule {
  type: DeckRuleType;
  accounts: string[];
  threshold?: number;
}

export interface DeckPostDisplay {
  expandContentWarnings?: boolean;
  showGallery?: boolean;
  stackImages?: boolean;
  keepPostsRendered?: boolean;
}

export interface DeckPostPresentation extends DeckPostDisplay {
  hideMediaButtons?: boolean;
  hideAltLabels?: boolean;
  longTextThresholds?: number[];
  hidePost?: boolean;
  ourtImageId?: string;
}

interface PostContent {
  account: string;
  contentHtml: string;
  hasGallery: boolean;
}

export function defaultDeckRule(type: DeckRuleType): DeckRule {
  return type === 'removeLongText'
    ? { type, accounts: [], threshold: 120 }
    : { type, accounts: [] };
}

export const imageTimelineRules = () => deckRuleTypes.map(defaultDeckRule);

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
    if (
      rule.type === 'removeLongText' &&
      'threshold' in item &&
      typeof item.threshold === 'number' &&
      Number.isFinite(item.threshold)
    ) {
      rule.threshold = Math.max(1, Math.floor(item.threshold));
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

export function removeLongText(html: string, threshold: number): string {
  const template = document.createElement('template');
  template.innerHTML = html;
  const match = Array.from(template.content.children)
    .filter((element) => element.tagName === 'P')
    .map((element) => element.firstElementChild)
    .find((element) => element?.tagName === 'SPAN');

  if (!match || match.textContent.length < threshold) return html;
  match.remove();
  return template.innerHTML;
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
  stackImages: (_, __, presentation) => {
    presentation.stackImages = true;
  },
  keepPostsRendered: (_, __, presentation) => {
    presentation.keepPostsRendered = true;
  },
  removeHideButtons: (_, __, presentation) => {
    presentation.hideMediaButtons = true;
  },
  removeAltLabels: (_, __, presentation) => {
    presentation.hideAltLabels = true;
  },
  removeLongText: (rule, post, presentation) => {
    const threshold = rule.threshold ?? 120;
    (presentation.longTextThresholds ??= []).push(threshold);
    post.contentHtml = removeLongText(post.contentHtml, threshold);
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
  const content = { ...post };
  const presentation: DeckPostPresentation = {};
  for (const rule of rules) {
    if (accountMatches(rule.accounts, content.account))
      ruleHandlers[rule.type](rule, content, presentation);
    if (presentation.hidePost) break;
  }
  return presentation;
}
