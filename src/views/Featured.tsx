'use client'

import { useState, useEffect } from 'react'
import { Header } from '../components/Header'
import { Footer } from '../components/Footer'
import { AdUnit } from '../components/AdUnit'
import { DiscountPopup } from '../components/DiscountPopup'
import { Alert } from '../components/Alert'
import { supabase } from '../lib/supabase'
import { callFn } from '@/lib/clientApi'
import { trackEvent, analyticsEvents } from '../lib/analytics'

// Premium is sold three ways. Monthly and yearly are fixed terms (30 or 365
// days per payment), not renewing subscriptions. Paid on CoinPay: any coin or PayPal.
type PremiumTerm = 'monthly' | 'yearly' | 'lifetime'
const PREMIUM_TERMS: Record<PremiumTerm, { label: string; cents: number; suffix: string; note: string }> = {
  monthly: { label: 'Monthly', cents: 500, suffix: '/month', note: '30 days per payment, nothing renews' },
  yearly: { label: 'Yearly', cents: 2000, suffix: '/year', note: '365 days per payment, nothing renews' },
  lifetime: { label: 'Lifetime', cents: 19900, suffix: ' one-time', note: 'Pay once, Premium forever' },
}

export default function FeaturedPage() {
  const [billingPeriod, setBillingPeriod] = useState<'yearly' | 'monthly'>('yearly')
  const [premiumTerm, setPremiumTerm] = useState<PremiumTerm>('yearly')
  const [showDiscountPopup, setShowDiscountPopup] = useState(false)
  const [selectedPlan, setSelectedPlan] = useState<string | null>(null)
  const [processingPlan, setProcessingPlan] = useState<string | null>(null)
  const [showEmailModal, setShowEmailModal] = useState(false)
  const [email, setEmail] = useState('')
  const [pendingPlan, setPendingPlan] = useState<typeof pricingPlans[0] | null>(null)
  const [pendingDiscount, setPendingDiscount] = useState<string | undefined>(undefined)
  const [alertMessage, setAlertMessage] = useState<{ type: 'success' | 'error' | 'info' | 'warning'; message: string } | null>(null)
  const [newsletterEmail, setNewsletterEmail] = useState('')
  const [isSubmittingNewsletter, setIsSubmittingNewsletter] = useState(false)

  useEffect(() => {
    const storedEmail = sessionStorage.getItem('userEmail')
    if (storedEmail) {
      setEmail(storedEmail)
    }

    const urlParams = new URLSearchParams(window.location.search)
    const success = urlParams.get('success')
    const cancelled = urlParams.get('cancelled')
    const plan = urlParams.get('plan')
    const tier = urlParams.get('tier')
    const userEmail = urlParams.get('email')

    if (success === 'true') {
      if (tier && userEmail) {
        localStorage.setItem('pendingTier', tier)
        sessionStorage.setItem('userEmail', userEmail)
      }
      const sessionId = urlParams.get('session')
      if (!sessionId) {
        window.location.href = '/submit'
        return
      }
      // Ask CoinPay how the session stands before moving on.
      callFn('coinpay-checkout', { method: 'GET', query: { session: sessionId } })
        .then((r) => r.json())
        .then((d) => {
          setAlertMessage(d.status === 'paid'
            ? { type: 'success', message: 'Payment received. Your plan is active; check your email for your management link.' }
            : { type: 'info', message: 'Payment is confirming. Your plan switches on as soon as it settles, and we email your management link.' })
        })
        .catch(() => undefined)
        .finally(() => { setTimeout(() => { window.location.href = '/submit' }, 4000) })
      return
    }

    if (cancelled === 'true' && plan) {
      setSelectedPlan(plan)
      setShowDiscountPopup(true)
      window.history.replaceState({}, '', '/featured')
    }
  }, [])

  const pricingPlans = [
    {
      name: 'Free',
      description: 'Perfect for trying us out',
      monthlyPrice: 0,
      yearlyPrice: 0,
      oneTime: false,
      oneTimePrice: 0,
      features: [
        'Dofollow backlink',
        'Submit 1 software listing',
        'Basic listing page',
        'Community visibility',
        'Standard review time (7-10 days)',
        '⚠️ Requires the SaaSRow badge on your site to go live',
        'No expiry: stays live while the badge is there (checked daily)',
      ],
    },
    {
      name: 'Featured',
      description: 'For growing companies',
      monthlyPrice: 2,
      yearlyPrice: 2,
      // One-time payment instead of a recurring subscription (priced inline).
      oneTime: true,
      oneTimePrice: 2,
      features: [
        '✅ $2 lifetime: one payment, no recurring fees',
        '✅ Permanent listings: no badge to keep on your site',
        '✨ Enhanced listing: overview, feature list, pricing table and "who it\'s for" on your page',
        'Dofollow backlink',
        'Up to 5 software listings',
        'Featured badge on listings',
        'Priority review (2-3 days)',
        'Monthly performance analytics',
        'Logo in category pages',
        'Social media mentions',
      ],
    },
    {
      name: 'Premium',
      description: 'For established brands',
      monthlyPrice: 5,
      yearlyPrice: 20,
      // Monthly, yearly or lifetime: see PREMIUM_TERMS.
      oneTime: false,
      oneTimePrice: 199,
      features: [
        '✅ $5/month, $20/year or $199 lifetime',
        '✅ Unlimited submissions: no daily cap, no review-queue cap',
        '✅ No badge required on your site',
        '✨ Enhanced listing on every listing: overview, features, pricing, who it\'s for',
        'Bulk listing through the API and CLI',
        'Dofollow backlink',
        'Unlimited software listings',
        'Homepage featured spot',
        'Same-day review',
        'Advanced analytics dashboard',
        'Newsletter feature (200K+ subscribers)',
        'Dedicated account manager',
        'SEO optimization support',
      ],
      isPopular: true,
    },
  ]

  const faqs = [
    {
      question: 'What is SaaSRow?',
      answer: 'SaaSRow is a growing software marketplace with 856,000+ monthly page views where users discover and compare software solutions.',
    },
    {
      question: 'How does pricing work?',
      answer: 'Featured is $2 lifetime (one payment, never renews). Premium is $5/month, $20/year or $199 once for lifetime access, and lifts every submission limit.',
    },
    {
      question: 'Are there any recurring charges?',
      answer: 'No. Featured and Premium Lifetime are single payments. Premium Monthly and Yearly buy 30 or 365 days per payment and never renew on their own; pay again whenever you want more time.',
    },
    {
      question: 'Can I list a commercial product for free, and do I have to renew it?',
      answer: 'Yes, and no. Product owners may submit and maintain listings for commercial products; the Terms of Service say so. A free listing costs nothing and does not expire, so there is nothing to renew. It is public while your site links back to its SaaSRow page (the badge), which we check daily. If the link goes missing we email you and you have three days to put it back before the listing is hidden.',
    },
    {
      question: 'How can I pay?',
      answer: 'Checkout runs on CoinPay: pay with Bitcoin, Ethereum, Solana, USDC, USDT and other coins, or with PayPal.',
    },
    {
      question: 'Can I upgrade later?',
      answer: 'Yes — you can move from Featured to Premium at any time by paying the Premium fee. Your existing listings stay live throughout.',
    },
  ]

  const getDisplayPrice = (plan: typeof pricingPlans[0]) => {
    if (plan.oneTime) return `$${plan.oneTimePrice.toFixed(2).replace(/\.00$/, '')}`
    if (plan.monthlyPrice === 0) return '$0'
    const price = billingPeriod === 'yearly' ? plan.yearlyPrice / 12 : plan.monthlyPrice
    return `$${price.toFixed(2).replace(/\.00$/, '')}`
  }

  const getSavings = (plan: typeof pricingPlans[0]) => {
    if (plan.oneTime || plan.monthlyPrice === 0) return null
    const yearlySavings = (plan.monthlyPrice * 12) - plan.yearlyPrice
    return yearlySavings > 0 ? `Save $${yearlySavings.toFixed(2)}/year` : null
  }

  const handleCheckout = async (plan: typeof pricingPlans[0], discountCode?: string) => {
    if (plan.name === 'Free') {
      window.location.href = '/submit'
      return
    }

    trackEvent(analyticsEvents.LISTING_UPGRADE_INITIATED, {
      plan: plan.name,
      billing_period: billingPeriod,
      has_discount: !!discountCode,
    });

    setPendingPlan(plan)
    setPendingDiscount(discountCode)
    setShowEmailModal(true)
  }

  const handleNewsletterSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newsletterEmail || isSubmittingNewsletter) return

    setIsSubmittingNewsletter(true)

    try {
      const response = await callFn('newsletter', {
        method: 'POST',
        body: { email: newsletterEmail },
      })

      const data = await response.json()

      if (response.ok) {
        setAlertMessage({
          type: 'success',
          message: 'Success! Check your email for your 50% discount code.'
        })
        setNewsletterEmail('')
      } else {
        setAlertMessage({
          type: 'error',
          message: data.error || 'Failed to subscribe. Please try again.'
        })
      }
    } catch (error) {
      console.error('Newsletter subscription error:', error)
      setAlertMessage({
        type: 'error',
        message: 'Something went wrong. Please try again.'
      })
    } finally {
      setIsSubmittingNewsletter(false)
    }
  }

  const proceedToCheckout = async () => {
    if (!pendingPlan || !email) return

    sessionStorage.setItem('userEmail', email)
    setProcessingPlan(pendingPlan.name)
    setShowEmailModal(false)

    try {
      const tier = pendingPlan.name.toLowerCase()
      const premium = tier === 'premium' ? PREMIUM_TERMS[premiumTerm] : null
      const isOneTime = pendingPlan.oneTime || premiumTerm === 'lifetime' && !!premium
      const currentUrl = window.location.origin + '/featured'
      const successUrl = `${currentUrl}?success=true&tier=${tier}&email=${encodeURIComponent(email)}&session={CHECKOUT_SESSION_ID}`
      const cancelUrl = `${currentUrl}?cancelled=true&plan=${tier}&period=${billingPeriod}`
      const listingId = new URLSearchParams(window.location.search).get('listing') || undefined

      const getCookie = (name: string) => {
        const value = `; ${document.cookie}`
        const parts = value.split(`; ${name}=`)
        if (parts.length === 2) return parts.pop()?.split(';').shift()
        return undefined
      }

      const response = await callFn('coinpay-checkout', {
        method: 'POST',
        body: {
          interval: premium && premiumTerm !== 'lifetime' ? (premiumTerm === 'monthly' ? 'month' : 'year') : undefined,
          success_url: successUrl,
          cancel_url: cancelUrl,
          mode: isOneTime ? 'payment' : 'subscription',
          tier,
          discount_code: pendingDiscount,
          customer_email: email,
          submission_id: listingId,
          datafast_visitor_id: getCookie('datafast_visitor_id'),
          datafast_session_id: getCookie('datafast_session_id'),
        },
      })

      const data = await response.json()

      if (response.ok && data.url) {
        trackEvent(analyticsEvents.LISTING_UPGRADE_COMPLETED, {
          plan: pendingPlan.name,
          email: email,
          billing_period: tier === 'premium' ? premiumTerm : billingPeriod,
          has_discount: !!pendingDiscount,
        });
        window.location.href = data.url
      } else {
        setAlertMessage({ type: 'error', message: `Failed to create checkout session: ${data.error || 'Unknown error'}` })
      }
    } catch (error) {
      console.error('Checkout error:', error)
      setAlertMessage({ type: 'error', message: 'Something went wrong. Please try again.' })
    } finally {
      setProcessingPlan(null)
      setPendingPlan(null)
      setPendingDiscount(undefined)
      setEmail('')
    }
  }

  return (
    <div className="min-h-screen bg-neutral-800 relative">
      <div className="absolute w-full h-1/2 top-[7.45%] left-0 pointer-events-none">
        <div className="absolute w-4/5 h-40 top-1/3 left-[12.93%] bg-[#4fffe34c] rotate-[37.69deg] blur-[150px]" />
        <div className="absolute w-4/5 h-40 top-1/4 left-[22.59%] bg-[#4fffe34c] rotate-[37.69deg] blur-[150px]" />
        <div className="absolute w-4/5 h-40 top-1/2 left-[3.22%] bg-[#e0ff044c] rotate-[37.69deg] blur-[150px]" />
        <div className="absolute w-4/5 h-40 bottom-0 left-[-3.60%] bg-[#e0ff044c] rotate-[37.69deg] blur-[150px]" />
      </div>

      <div className="relative z-10">
        <Header />

        <div className="w-full bg-gradient-to-r from-[#E0FF04] to-[#4FFFE3] py-4 px-4">
          <div className="max-w-[1200px] mx-auto">
            <div className="flex flex-col md:flex-row items-center justify-between gap-4">
              <div className="flex items-center gap-3 flex-wrap md:flex-nowrap">
                <div className="bg-neutral-800 rounded-full px-4 py-1 text-white font-ubuntu font-bold text-sm whitespace-nowrap">
                  LIMITED OFFER
                </div>
                <p className="text-neutral-800 font-ubuntu font-bold text-lg">
                  Subscribe to our newsletter and get 50% OFF — applies to all one-time plans!
                </p>
              </div>
              <form onSubmit={handleNewsletterSubmit} className="flex gap-2 w-full md:w-auto">
                <input
                  type="email"
                  value={newsletterEmail}
                  onChange={(e) => setNewsletterEmail(e.target.value)}
                  placeholder="Enter your email"
                  className="px-4 py-2 rounded-full bg-neutral-800 text-white font-ubuntu outline-none focus:ring-2 focus:ring-white placeholder:text-neutral-400 min-w-[280px]"
                  disabled={isSubmittingNewsletter}
                />
                <button
                  type="submit"
                  disabled={isSubmittingNewsletter || !newsletterEmail}
                  className="px-6 py-2 rounded-full bg-neutral-800 text-white font-ubuntu font-bold hover:bg-neutral-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap border-2 border-white"
                >
                  {isSubmittingNewsletter ? 'Subscribing...' : 'Get 50% OFF'}
                </button>
              </form>
            </div>
          </div>
        </div>

        <section className="w-full max-w-[1200px] mx-auto px-4 py-12 text-center">
          <h1 className="text-white text-5xl font-bold font-ubuntu mb-4">
            Get Your Software Featured
          </h1>
          <p className="text-white text-xl max-w-3xl mx-auto mb-12 font-ubuntu">
            SaaSRow is a growing software marketplace with 856,000+ monthly page views.
            <br />
            People visit our platform when looking for alternatives or when comparing products.
          </p>

          <AdUnit />

          <p className="text-[#4FFFE3] text-lg font-ubuntu font-bold mb-8">
            Featured is $2 lifetime: one payment, never renews. Premium lifts every limit from $5/month.
          </p>
          <p className="text-white/70 text-sm font-ubuntu -mt-6 mb-8">
            Pay with Bitcoin, Ethereum, Solana, USDC and other coins, or PayPal, on CoinPay checkout.
          </p>

          <div className="grid md:grid-cols-3 gap-6 mb-16">
            {pricingPlans.map((plan) => (
              <div
                key={plan.name}
                className={`relative bg-[#3a3a3a] rounded-3xl p-8 ${
                  plan.isPopular ? 'ring-2 ring-[#4FFFE3]' : ''
                }`}
              >
                {plan.isPopular && (
                  <div className="absolute -top-4 left-1/2 -translate-x-1/2 bg-gradient-to-r from-[#E0FF04] to-[#4FFFE3] text-neutral-800 px-6 py-1 rounded-full text-sm font-bold">
                    Most Popular
                  </div>
                )}
                <h3 className="text-white text-3xl font-bold font-ubuntu mb-2">{plan.name}</h3>
                <p className="text-white/70 mb-6 font-ubuntu">{plan.description}</p>
                {plan.name === 'Premium' ? (
                  <>
                    <div className="flex gap-1 mb-4 bg-neutral-800 rounded-full p-1" role="group" aria-label="Premium billing">
                      {(Object.keys(PREMIUM_TERMS) as PremiumTerm[]).map((term) => (
                        <button
                          key={term}
                          type="button"
                          onClick={() => setPremiumTerm(term)}
                          aria-pressed={premiumTerm === term}
                          className={`flex-1 py-1 rounded-full text-sm font-ubuntu ${premiumTerm === term ? 'bg-[#4FFFE3] text-neutral-800 font-bold' : 'text-white/70'}`}
                        >
                          {PREMIUM_TERMS[term].label}
                        </button>
                      ))}
                    </div>
                    <div className="mb-2">
                      <span className="text-white text-5xl font-bold font-ubuntu">
                        ${PREMIUM_TERMS[premiumTerm].cents / 100}
                      </span>
                      <span className="text-white/70 font-ubuntu">{PREMIUM_TERMS[premiumTerm].suffix}</span>
                    </div>
                    <p className="text-[#4FFFE3] text-sm font-ubuntu mb-4">{PREMIUM_TERMS[premiumTerm].note}</p>
                  </>
                ) : (
                <div className="mb-2">
                  <span className="text-white text-5xl font-bold font-ubuntu">
                    {getDisplayPrice(plan)}
                  </span>
                  <span className="text-white/70 font-ubuntu">{plan.oneTime ? ' lifetime' : '/month'}</span>
                </div>
                )}
                {plan.oneTime && (
                  <p className="text-[#4FFFE3] text-sm font-ubuntu mb-4">Pay once, listed forever</p>
                )}
                {!plan.oneTime && plan.name !== 'Premium' && billingPeriod === 'yearly' && getSavings(plan) && (
                  <p className="text-[#4FFFE3] text-sm font-ubuntu mb-4">{getSavings(plan)}</p>
                )}
                {!plan.oneTime && plan.name !== 'Premium' && billingPeriod === 'yearly' && plan.yearlyPrice > 0 && (
                  <p className="text-white/50 text-sm font-ubuntu mb-4">
                    Billed ${plan.yearlyPrice.toFixed(2)} annually
                  </p>
                )}
                <button
                  onClick={() => handleCheckout(plan)}
                  disabled={processingPlan !== null}
                  className="w-full py-3 rounded-full bg-gradient-to-b from-[#E0FF04] to-[#4FFFE3] text-neutral-800 font-ubuntu font-bold hover:opacity-90 transition-opacity mb-6 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {processingPlan === plan.name ? 'Processing...' : plan.name === 'Free' ? 'Submit Now' : 'Get Started'}
                </button>
                <ul className="space-y-3 text-left">
                  {plan.features.map((feature, idx) => (
                    <li key={idx} className="flex items-start gap-3 text-white font-ubuntu">
                      <svg
                        className="w-5 h-5 text-[#4FFFE3] flex-shrink-0 mt-0.5"
                        fill="currentColor"
                        viewBox="0 0 20 20"
                      >
                        <path
                          fillRule="evenodd"
                          d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                          clipRule="evenodd"
                        />
                      </svg>
                      <span className="text-sm">{feature}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          <div className="mb-12">
            <h2 className="text-white text-4xl font-bold font-ubuntu mb-8">
              Frequently Asked Questions
            </h2>
            <p className="text-white text-xl max-w-3xl mx-auto mb-8 font-ubuntu">
              Quick answers to questions you may have. If you don't see what's on your mind, reach
              out to us anytime on social media
            </p>
            <div className="space-y-4 max-w-3xl mx-auto">
              {faqs.map((faq, idx) => (
                <div key={idx} className="bg-[#3a3a3a] rounded-2xl p-6 text-left">
                  <h3 className="text-white text-xl font-bold font-ubuntu mb-2">
                    {faq.question}
                  </h3>
                  <p className="text-white/70 font-ubuntu">{faq.answer}</p>
                </div>
              ))}
            </div>
          </div>
        </section>
        <Footer />
      </div>

      {showDiscountPopup && (
        <DiscountPopup
          onClose={() => setShowDiscountPopup(false)}
          currentBillingPeriod={billingPeriod}
          onApplyDiscount={(selectedBillingPeriod) => {
            setBillingPeriod(selectedBillingPeriod)
            setShowDiscountPopup(false)
            const plan = pricingPlans.find(p => p.name.toLowerCase() === selectedPlan)
            if (plan) {
              handleCheckout(plan, '50OFF')
            }
          }}
        />
      )}

      {showEmailModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-[#3a3a3a] rounded-3xl p-8 max-w-md w-full">
            <h3 className="text-white text-2xl font-bold font-ubuntu mb-4">
              Enter Your Email
            </h3>
            <p className="text-white/70 font-ubuntu mb-6">
              We'll send your management link to this email so you can track and edit your listings.
            </p>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="your@email.com"
              className="w-full bg-neutral-800 text-white font-ubuntu px-4 py-3 rounded-xl outline-none focus:ring-2 focus:ring-[#4FFFE3] mb-6"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter' && email) {
                  proceedToCheckout()
                }
              }}
            />
            <div className="flex gap-3">
              <button
                onClick={() => {
                  setShowEmailModal(false)
                  setPendingPlan(null)
                  setPendingDiscount(undefined)
                  setEmail('')
                }}
                className="flex-1 py-3 rounded-full bg-neutral-700 text-white font-ubuntu font-bold hover:bg-neutral-600 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={proceedToCheckout}
                disabled={!email || processingPlan !== null}
                className="flex-1 py-3 rounded-full bg-gradient-to-b from-[#E0FF04] to-[#4FFFE3] text-neutral-800 font-ubuntu font-bold hover:opacity-90 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {processingPlan ? 'Processing...' : 'Continue'}
              </button>
            </div>
          </div>
        </div>
      )}

      {alertMessage && (
        <Alert
          type={alertMessage.type}
          message={alertMessage.message}
          onClose={() => setAlertMessage(null)}
        />
      )}
    </div>
  )
}
