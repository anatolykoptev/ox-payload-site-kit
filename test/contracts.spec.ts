import { describe, expect, it } from 'vitest'
import {
  CALLBAR_COVER_ATTR,
  CLICK_TO_CALL_EVENT,
  CONSENT_COOKIE,
  EMAIL_CTA_CLICK_EVENT,
  GA_EVENT_ATTR,
  GA_EVENT_NAMES,
  GA_EVENTS,
  TEXT_CTA_CLICK_EVENT,
} from '../src/contracts/index.js'

describe('contracts', () => {
  it('pins the cookie and attribute names later client modules rely on', () => {
    expect(CONSENT_COOKIE).toBe('oxk_consent')
    expect(CALLBAR_COVER_ATTR).toBe('data-covers-call-bar')
    expect(GA_EVENT_ATTR).toBe('data-ga-event')
  })

  it('pins the analytics event names', () => {
    expect(CLICK_TO_CALL_EVENT).toBe('click_to_call')
    expect(TEXT_CTA_CLICK_EVENT).toBe('text_cta_click')
    expect(EMAIL_CTA_CLICK_EVENT).toBe('email_cta_click')
    expect(GA_EVENT_NAMES).toEqual(['click_to_call', 'text_cta_click', 'email_cta_click'])
    expect(GA_EVENTS).toEqual({
      clickToCall: 'click_to_call',
      textCtaClick: 'text_cta_click',
      emailCtaClick: 'email_cta_click',
    })
  })
})
