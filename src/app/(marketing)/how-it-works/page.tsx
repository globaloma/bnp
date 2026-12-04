import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import { company, nav, steps } from "@/lib/site-content";
import { Button } from "@/components/ui/button";
import { PageHero } from "@/components/marketing/page-hero";
import { SectionHeading } from "@/components/marketing/section-heading";
import { Reveal } from "@/components/marketing/reveal";
import { Steps } from "@/components/marketing/steps";
import { OperationDemo } from "@/components/marketing/operation-demo";
import { AccountVideo } from "@/components/marketing/account-video";

export const metadata: Metadata = {
  title: "How it works",
  description: `How to start with ${company.name}: sign up, send your stock and we pick, pack and deliver every order. Most merchants are live in five to seven days.`,
};

export default function HowItWorksPage() {
  return (
    <>
      <PageHero
        crumb="How it works"
        title="From sign up to delivered, without the stress."
        description={steps.description}
        image="/images/marketing/delivery-van.jpg"
      />

      <section id="see-it-work" className="scroll-mt-24 bg-white py-20 sm:py-28">
        <div className="container-page">
          <SectionHeading
            align="center"
            label="See it in action"
            title="Watch the whole operation, live."
            description="This is what you see from your dashboard, from the moment stock lands to the moment your customer confirms delivery."
          />
          <Reveal className="mt-14">
            <OperationDemo />
          </Reveal>
        </div>
      </section>

      <section className="bg-navy py-20 sm:py-28">
        <div className="container-page">
          <SectionHeading
            align="center"
            tone="dark"
            label="Step by step"
            title="Open your merchant account in minutes."
            description="A quick walkthrough of the whole sign-up, from choosing your plan to your first login."
          />
          <Reveal className="mt-14">
            <AccountVideo />
          </Reveal>
          <Reveal className="mt-10 flex justify-center">
            <Button render={<Link href={nav.signUp.href} />} size="xl">
              Create your account
              <ArrowRight />
            </Button>
          </Reveal>
        </div>
      </section>

      <section className="bg-cream bg-dots py-20 sm:py-28">
        <div className="container-page">
          <SectionHeading align="center" label={steps.label} title="Six steps. Most merchants are live within a week." />
          <div className="mt-16">
            <Steps layout="timeline" />
          </div>
        </div>
      </section>

      <section className="bg-white py-20 sm:py-28">
        <div className="container-page grid items-center gap-14 lg:grid-cols-2">
          <Reveal className="relative aspect-[4/3] overflow-hidden rounded-2xl">
            <Image
              src="/images/marketing/stock-check.jpg"
              alt="Checking a delivery of stock as it arrives"
              fill
              sizes="(min-width: 1024px) 36rem, 100vw"
              className="object-cover"
            />
          </Reveal>
          <div>
            <SectionHeading
              label="Before you start"
              title="All you need to get going."
              description="There's no paperwork maze. Have these ready and we'll take it from there."
            />
            <ul className="mt-8 flex flex-col gap-4">
              {steps.needs.map((n, i) => (
                <Reveal
                  as="li"
                  key={n}
                  delay={i * 0.06}
                  className="flex items-center gap-4 rounded-xl border border-stone bg-cream/50 p-4"
                >
                  <CheckCircle2 className="size-6 shrink-0 text-teal" />
                  <span className="text-base font-semibold text-navy">{n}</span>
                </Reveal>
              ))}
            </ul>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Button render={<Link href={nav.signUp.href} />} size="xl">
                Create your account
                <ArrowRight />
              </Button>
              <Button render={<Link href={nav.quote.href} />} size="xl" variant="outline" className="border-navy/20">
                Estimate my cost first
              </Button>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
