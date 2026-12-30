import { describe, expect, it } from 'vitest';

import {
  authorAndImageRuleTypes,
  defaultDeckRule,
  evaluateDeckRules,
  findOurtImageId,
  imageTimelineRules,
  setDeckRulesEnabled,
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
        ...defaultDeckRule('hidePostText'),
        accounts: ['@artist@example.com'],
      },
      {
        ...defaultDeckRule('removeAltLabels'),
        accounts: ['@other@example.com'],
      },
      defaultDeckRule('removeHideButtons'),
    ];
    expect(evaluateDeckRules(rules, post)).toEqual({
      hidePostText: true,
      hideMediaButtons: true,
    });
    expect(post.contentHtml).toContain('Long prompt');
  });

  it('hides text regardless of its length, without removing original links used by image rules', () => {
    const textOnly = {
      ...post,
      contentHtml: '<p>Short text</p>',
      hasGallery: false,
    };
    expect(
      evaluateDeckRules([defaultDeckRule('hidePostText')], textOnly),
    ).toEqual({ hidePostText: true });
    expect(textOnly.contentHtml).toBe('<p>Short text</p>');
    const linked = {
      ...textOnly,
      contentHtml: '<p><a href="https://ourt-ai.work/image/abc">Image</a></p>',
    };
    expect(
      evaluateDeckRules(
        [
          defaultDeckRule('hidePostText'),
          defaultDeckRule('removeArticle'),
          defaultDeckRule('fetchOurtAI'),
        ],
        linked,
      ),
    ).toEqual({ hidePostText: true, ourtImageId: 'abc' });
  });

  it('hides the hashtag and action bars independently without changing the post', () => {
    expect(
      evaluateDeckRules([defaultDeckRule('hideHashtagBar')], post),
    ).toEqual({ hideHashtagBar: true });
    expect(evaluateDeckRules([defaultDeckRule('hideActionBar')], post)).toEqual(
      { hideActionBar: true },
    );
    expect(
      evaluateDeckRules(
        [defaultDeckRule('hideHashtagBar'), defaultDeckRule('hideActionBar')],
        post,
      ),
    ).toEqual({ hideHashtagBar: true, hideActionBar: true });
    expect(evaluateDeckRules(imageTimelineRules(), post)).not.toHaveProperty(
      'hideHashtagBar',
    );
    expect(evaluateDeckRules(imageTimelineRules(), post)).not.toHaveProperty(
      'hideActionBar',
    );
  });

  it('makes showing all attachments an independent opt-in display setting', () => {
    expect(evaluateDeckRules(imageTimelineRules(), post)).not.toHaveProperty(
      'showAllAttachments',
    );
    expect(
      evaluateDeckRules([defaultDeckRule('showAllAttachments')], post),
    ).toEqual({ showAllAttachments: true });
  });

  it('enables and disables the author-and-images settings together, preserving unrelated rules', () => {
    const existing = [
      defaultDeckRule('stackImages'),
      defaultDeckRule('keepPostsRendered'),
    ];
    const selected = setDeckRulesEnabled(
      existing,
      authorAndImageRuleTypes,
      true,
    );
    expect(evaluateDeckRules(selected, post)).toEqual({
      showGallery: true,
      stackImages: true,
      keepPostsRendered: true,
      hidePostText: true,
      hideHashtagBar: true,
      hideActionBar: true,
      hideMediaButtons: true,
      hideAltLabels: true,
    });
    expect(
      evaluateDeckRules(selected, { ...post, hasGallery: false }).hidePost,
    ).toBe(true);
    expect(
      setDeckRulesEnabled(selected, authorAndImageRuleTypes, false),
    ).toEqual(existing);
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
      hidePostText: true,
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
});
