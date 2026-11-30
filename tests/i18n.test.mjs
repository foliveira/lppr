// public/i18n.js: which language the page is in, and the words of each. The page's fixed text is checked against
// index.html as it is shipped.
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chooseLanguage, wordsFor, translatePage, WORDS, PAGE } from '../public/i18n.js'

const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8')
const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()
const hrefs = (s) => [...s.matchAll(/href="([^"]+)"/g)].map((m) => m[1])

describe('chooseLanguage', () => {
	test('is Portuguese when the browser puts Portuguese first', () => {
		assert.equal(chooseLanguage(['pt-PT', 'en-GB']), 'pt')
		assert.equal(chooseLanguage(['pt-BR']), 'pt')
		assert.equal(chooseLanguage(['PT']), 'pt')
	})

	test('is English when the browser puts English first', () => {
		assert.equal(chooseLanguage(['en-US', 'pt-PT']), 'en')
	})

	test('goes by whichever of the two comes first, past other languages', () => {
		assert.equal(chooseLanguage(['es-ES', 'pt-PT', 'en']), 'pt')
		assert.equal(chooseLanguage(['fr', 'en', 'pt']), 'en')
	})

	test('is English when the browser asks for neither', () => {
		assert.equal(chooseLanguage(['fr-FR', 'de']), 'en')
		assert.equal(chooseLanguage([]), 'en')
		assert.equal(chooseLanguage(), 'en')
	})

	test('does what the address asks, if it asks for one of the two', () => {
		assert.equal(chooseLanguage(['pt-PT'], 'en'), 'en')
		assert.equal(chooseLanguage(['en-GB'], 'pt'), 'pt')
		assert.equal(chooseLanguage(['pt-PT'], 'fr'), 'pt')
	})
})

describe('the words', () => {
	test('both languages have the same words, with the same blanks to fill', () => {
		assert.deepEqual(Object.keys(WORDS.pt).sort(), Object.keys(WORDS.en).sort())
		for (const key of Object.keys(WORDS.en)) assert.deepEqual(placeholders(WORDS.pt[key]), placeholders(WORDS.en[key]), key)
	})

	test('fills in the blanks', () => {
		const pt = wordsFor('pt')
		assert.equal(pt('final', { rwy: pt('runway', { name: '17' }) }), 'Em final para a pista 17')
		assert.equal(wordsFor('en')('lastHeard', { n: 12 }), 'Last heard 12 s ago')
	})

	test('falls back to English, then to the key', () => {
		assert.equal(wordsFor('xx')('calm'), 'Calm')
		assert.equal(wordsFor('pt')('nonsense'), 'nonsense')
	})

	test('the compass has eight points in each language', () => {
		for (const lang of ['en', 'pt']) assert.equal(wordsFor(lang)('compass').split(' ').length, 8)
	})
})

describe('the page', () => {
	test('every element marked in index.html has its Portuguese, and nothing else does', () => {
		const marked = [...html.matchAll(/data-i18n="(\w+)"/g)].map((m) => m[1])
		assert.equal(new Set(marked).size, marked.length, 'each mark is used once')
		assert.deepEqual(marked.slice().sort(), Object.keys(PAGE).sort())
	})

	test('the Portuguese acknowledgements link to the same places as the English', () => {
		const credits = html.slice(html.indexOf('<div id="credits"'), html.indexOf('<p id="made-by"'))
		assert.deepEqual(hrefs(PAGE.credits.html), hrefs(credits))
		const madeBy = html.slice(html.indexOf('<p id="made-by"'), html.indexOf('</p>', html.indexOf('<p id="made-by"')))
		assert.deepEqual(hrefs(PAGE.madeBy.html), hrefs(madeBy))
	})

	test('translatePage sets the text, the markup and the attributes', () => {
		const el = (key) => ({ dataset: { i18n: key }, attrs: {}, setAttribute(n, v) { this.attrs[n] = v } })
		const els = [el('wind'), el('search'), el('madeBy')]
		const doc = { documentElement: { lang: 'en' }, querySelectorAll: () => els }
		translatePage(doc, 'pt')
		assert.equal(doc.documentElement.lang, 'pt-PT')
		assert.equal(els[0].textContent, 'Vento')
		assert.equal(els[1].attrs.placeholder, PAGE.search.placeholder)
		assert.equal(els[1].attrs['aria-label'], PAGE.search['aria-label'])
		assert.equal(els[2].innerHTML, PAGE.madeBy.html)
	})

	test('translatePage leaves the English page alone', () => {
		const doc = { documentElement: { lang: 'en' }, querySelectorAll: () => assert.fail('should not look') }
		translatePage(doc, 'en')
		assert.equal(doc.documentElement.lang, 'en')
	})
})
