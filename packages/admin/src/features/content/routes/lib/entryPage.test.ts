/// <reference types="node" />

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ContentType } from '../entryTypes.ts'
import { hasUnpublishedChanges } from './entryPage.ts'

const fields: ContentType['fields'] = [{ name: 'more_info', type: 'richtext' }]

test('detects a saved change to more_info without any form edits', () => {
  const entry = {
    status: 'published' as const,
    more_info: '<p>Updated</p>',
    published_data: { more_info: '<p>Published</p>' },
  }

  assert.equal(hasUnpublishedChanges(entry, fields), true)
  assert.equal(
    hasUnpublishedChanges({ ...entry, published_data: { more_info: entry.more_info } }, fields),
    false,
  )
})

test('detects a change saved only in a translation of more_info', () => {
  const snapshot = {
    more_info: '<p>Published</p>',
    localized: { es: { more_info: '<p>Publicado</p>' } },
  }
  const entry = { ...snapshot, status: 'published' as const, published_data: snapshot }

  assert.equal(hasUnpublishedChanges(entry, fields), false)
  assert.equal(
    hasUnpublishedChanges({ ...entry, localized: { es: { more_info: '<p>Nuevo</p>' } } }, fields),
    true,
  )
})

test('compares saved fields missing from an older snapshot', () => {
  const entry = {
    status: 'published' as const,
    more_info: '<p>New field</p>',
    published_data: { title: 'Published' },
  }

  assert.equal(hasUnpublishedChanges(entry, fields), true)
  assert.equal(hasUnpublishedChanges({ ...entry, more_info: null }, fields), false)
  assert.equal(hasUnpublishedChanges({ ...entry, published_data: null }, fields), false)
})

test('ignores object key order, virtual fields, and equivalent timestamps', () => {
  const entry = {
    status: 'published' as const,
    sections: [{ title: 'Example', body: 'Text' }],
    event_at: '2026-12-20T16:00:00.000Z',
    related: ['another-entry'],
    updated_at: '2026-12-20T17:00:00.000Z',
    published_data: {
      sections: [{ body: 'Text', title: 'Example' }],
      event_at: '2026-12-20T16:00:00',
    },
  }

  assert.equal(
    hasUnpublishedChanges(entry, [
      { name: 'sections', type: 'array' },
      { name: 'event_at', type: 'datetime' },
      { name: 'related', type: 'relation', relationType: 'many-to-many' },
    ]),
    false,
  )
})
