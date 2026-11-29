import { OnboardingStep } from "@/features/onboarding/wizard";

export const metadata = { title: "Onboarding: direct deposit" };

export default function EmployeeMeOnboardingDepositPage() {
  return <OnboardingStep step={3} />;
}
