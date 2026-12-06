import { SurveyForm } from "./survey-form"

export default async function SurveyPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-6" dir="rtl">
      <SurveyForm token={token} />
    </main>
  )
}
