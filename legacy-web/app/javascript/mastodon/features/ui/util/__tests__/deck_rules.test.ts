import { describe, expect, it } from 'vitest';

import {
  defaultDeckRule,
  evaluateDeckRules,
  findOurtImageId,
  imageTimelineRules,
  removeLongText,
} from '../deck_rules';

describe('deck display rules', () => {
  const post = {
    account: 'artist@example.com',
    contentHtml:
      '<p><span>Long prompt</span><span>keep</span></p><p><a href="https://example.com">other</a></p>',
    hasGallery: true,
  };

  it('matches all accounts or the selected account without changing the original post', () => {
    const rules = [
      {
        ...defaultDeckRule('removeLongText'),
        accounts: ['@artist@example.com'],
        threshold: 10,
      },
      {
        ...defaultDeckRule('removeAltLabels'),
        accounts: ['@other@example.com'],
      },
      defaultDeckRule('removeHideButtons'),
    ];
    expect(evaluateDeckRules(rules, post)).toEqual({
      longTextThresholds: [10],
      hideMediaButtons: true,
    });
    expect(post.contentHtml).toContain('Long prompt');
    expect(removeLongText(post.contentHtml, 10)).toBe(
      '<p><span>keep</span></p><p><a href="https://example.com">other</a></p>',
    );
    expect(removeLongText(post.contentHtml, 120)).toBe(post.contentHtml);
  });

  it('keeps native galleries and OurtAI links, hiding text-only posts', () => {
    const rules = imageTimelineRules();
    expect(evaluateDeckRules(rules, post)).toEqual({
      expandContentWarnings: true,
      showGallery: true,
      stackImages: true,
      keepPostsRendered: true,
      hideMediaButtons: true,
      hideAltLabels: true,
      longTextThresholds: [120],
    });
    expect(
      evaluateDeckRules(rules, { ...post, hasGallery: false }).hidePost,
    ).toBe(true);
    const linked = {
      ...post,
      hasGallery: false,
      contentHtml:
        '<p><a href="https://ourt-ai.work/image/abc-123">Image</a></p>',
    };
    expect(evaluateDeckRules(rules, linked).ourtImageId).toBe('abc-123');
    expect(evaluateDeckRules(rules, linked).hidePost).toBeUndefined();
    expect(
      findOurtImageId(
        '<a href="https://ourt-ai.work.example.com/image/x">bad</a>',
      ),
    ).toBeUndefined();
  });

  it('applies content and filtering rules in their configured order', () => {
    const linked = {
      ...post,
      hasGallery: false,
      contentHtml:
        '<p><span><a href="https://ourt-ai.work/image/abc">Image</a></span></p>',
    };
    const trim = { ...defaultDeckRule('removeLongText'), threshold: 5 };
    const filter = defaultDeckRule('removeArticle');
    expect(evaluateDeckRules([trim, filter], linked).hidePost).toBe(true);
    expect(evaluateDeckRules([filter, trim], linked).hidePost).toBeUndefined();
  });
});
