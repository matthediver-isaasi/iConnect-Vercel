import { useState } from "react";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";

/** Questions and answers, with the first one open. `items` are `{ q, a, compare }`. */
export default function FaqSection({ items, intro }) {
  const [question, setQuestion] = useState("0");
  return (
    <section id="faqs" tabIndex={-1} className="scroll-mt-16 bg-slate-50 py-16 outline-none" aria-labelledby="faqs-title">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 lg:grid-cols-[1fr_2fr]">
        <div>
          <h2 id="faqs-title" className="text-3xl font-bold tracking-tight md:text-4xl">Frequently asked questions.</h2>
          {intro && <p className="mt-2 text-slate-600">{intro}</p>}
        </div>
        <Accordion type="single" collapsible value={question} onValueChange={setQuestion} className="space-y-2">
          {items.map((item, index) => (
            <AccordionItem key={index} value={String(index)} className="rounded-xl border bg-white px-4">
              <AccordionTrigger className="text-left font-semibold" data-testid={`button-faq-${index}`}>{item.q}</AccordionTrigger>
              <AccordionContent className="whitespace-pre-line text-slate-600">
                {item.a}
                {item.compare && (
                  <a href="/iconnect/pricing#compare" data-testid="link-faq-compare" className="mt-2 block font-semibold text-primary underline">
                    Compare all features
                  </a>
                )}
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </div>
    </section>
  );
}
