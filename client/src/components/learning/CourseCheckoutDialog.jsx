import React, { useEffect, useMemo, useRef, useState } from 'react';
import { loadStripe } from '@stripe/stripe-js';
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { AlertCircle, CheckCircle2, CreditCard, Loader2, Lock } from 'lucide-react';
import { formatCoursePrice, lmsApi } from '@/lib/lmsApi';

function CoursePaymentForm({ courseId, orderId, paymentIntentId, amountLabel, onConfirmed }) {
  const stripe = useStripe();
  const elements = useElements();
  const submittedRef = useRef(false);
  const [ready, setReady] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submittedRef.current || !stripe || !elements || !ready) return;
    submittedRef.current = true;
    setSubmitting(true);
    setError('');

    try {
      const result = await stripe.confirmPayment({
        elements,
        confirmParams: {
          return_url: window.location.href,
        },
        redirect: 'if_required',
      });

      if (result.error) {
        setError(result.error.message || 'Payment could not be completed. Please try again.');
        submittedRef.current = false;
        setSubmitting(false);
        return;
      }

      const confirmRes = await lmsApi.confirmCourseCheckout(courseId, {
        order_id: orderId,
        payment_intent_id: result.paymentIntent?.id || paymentIntentId,
      });

      if (confirmRes?.ok || confirmRes?.enrolment) {
        onConfirmed?.(confirmRes);
      } else {
        setError(confirmRes?.error || 'Payment succeeded, but enrolment confirmation is pending.');
        submittedRef.current = false;
      }
    } catch (err) {
      setError(err.message || 'Payment confirmation failed. Please try again.');
      submittedRef.current = false;
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4" aria-label="Secure course payment">
      <div className="rounded-lg border bg-slate-50 p-3 flex items-center justify-between text-sm">
        <span className="text-slate-600">Total due</span>
        <span className="font-semibold text-slate-900">{amountLabel}</span>
      </div>

      {!ready && !error && (
        <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-500" role="status">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>Loading secure card fields…</span>
        </div>
      )}

      <PaymentElement
        onReady={() => setReady(true)}
        onLoadError={() => setError('Unable to load secure payment form. Please close and try again.')}
      />

      {error && (
        <div
          role="alert"
          className="rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-800 flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      <div className="flex items-center justify-between pt-2">
        <span className="text-xs text-slate-500 inline-flex items-center gap-1">
          <Lock className="w-3 h-3" />
          Secured by Stripe
        </span>
        <Button type="submit" disabled={!stripe || !elements || !ready || submitting}>
          {submitting ? (
            <>
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              Processing…
            </>
          ) : (
            <>
              <CreditCard className="w-4 h-4 mr-2" />
              Pay {amountLabel}
            </>
          )}
        </Button>
      </div>
    </form>
  );
}

export default function CourseCheckoutDialog({ open, onOpenChange, course, pricing, onEnrolled }) {
  const [loading, setLoading] = useState(false);
  const [session, setSession] = useState(null);
  const [error, setError] = useState('');
  const [completed, setCompleted] = useState(false);

  useEffect(() => {
    if (!open || !course?.id) {
      setSession(null);
      setError('');
      setCompleted(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError('');
    lmsApi
      .initiateCourseCheckout(course.id)
      .then((res) => {
        if (cancelled) return;
        if (res?.already_enrolled) {
          setCompleted(true);
          onEnrolled?.(res);
          return;
        }
        if (!res?.client_secret || !res?.publishable_key) {
          throw new Error(res?.error || 'Unable to start secure checkout');
        }
        setSession(res);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || 'Unable to initialise checkout');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, course?.id]);

  const stripePromise = useMemo(
    () => (session?.publishable_key ? loadStripe(session.publishable_key) : null),
    [session?.publishable_key]
  );

  const amountLabel = formatCoursePrice(
    session?.amount_minor != null ? session.amount_minor / 100 : pricing?.applicable_amount,
    session?.currency || pricing?.currency || 'GBP'
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-testid="course-checkout-dialog">
        <DialogHeader>
          <DialogTitle>Enrol in {course?.title}</DialogTitle>
          <DialogDescription>
            Complete payment to unlock immediate access to this course.
          </DialogDescription>
        </DialogHeader>

        {completed ? (
          <div className="py-6 text-center space-y-3">
            <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" />
            <p className="text-sm font-semibold text-slate-900">Enrolment confirmed!</p>
            <p className="text-xs text-slate-600">You now have access to this course.</p>
          </div>
        ) : loading ? (
          <div className="py-10 flex items-center justify-center gap-2 text-sm text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Preparing checkout…</span>
          </div>
        ) : error ? (
          <div className="space-y-4">
            <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
            <div className="flex justify-end">
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Close
              </Button>
            </div>
          </div>
        ) : session && stripePromise ? (
          <Elements stripe={stripePromise} options={{ clientSecret: session.client_secret }}>
            <CoursePaymentForm
              courseId={course.id}
              orderId={session.order_id}
              paymentIntentId={session.payment_intent_id}
              amountLabel={amountLabel}
              onConfirmed={(res) => {
                setCompleted(true);
                onEnrolled?.(res);
              }}
            />
          </Elements>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
