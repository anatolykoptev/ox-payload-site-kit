/**
 * Shared constants for later client modules (call bar, consent and analytics).
 * These strings are part of the contract between server-rendered markup and the
 * client scripts that read them, so they live in one dependency-free place.
 */

export const CONSENT_COOKIE = 'oxk_consent'

export const CALLBAR_COVER_ATTR = 'data-covers-call-bar'

export const GA_EVENT_ATTR = 'data-ga-event'

export const CLICK_TO_CALL_EVENT = 'click_to_call'

export const TEXT_CTA_CLICK_EVENT = 'text_cta_click'

export const EMAIL_CTA_CLICK_EVENT = 'email_cta_click'

/** Analytics event names carried by {@link GA_EVENT_ATTR}. */
export const GA_EVENT_NAMES = [CLICK_TO_CALL_EVENT, TEXT_CTA_CLICK_EVENT, EMAIL_CTA_CLICK_EVENT] as const

export type GaEventName = (typeof GA_EVENT_NAMES)[number]

export type GaEvent = GaEventName

/** The same event names keyed by their call-site shorthand. */
export const GA_EVENTS: Record<'clickToCall' | 'textCtaClick' | 'emailCtaClick', GaEventName> = {
  clickToCall: CLICK_TO_CALL_EVENT,
  textCtaClick: TEXT_CTA_CLICK_EVENT,
  emailCtaClick: EMAIL_CTA_CLICK_EVENT,
}
