import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-5xl flex-col justify-center px-4 py-12 sm:px-6 lg:px-8">
      <Card className="overflow-hidden">
        <CardContent className="px-6 py-10 sm:px-10 sm:py-14 lg:px-14">
          <div className="mx-auto max-w-3xl space-y-7 text-center">
            <Badge variant="secondary">Family Management System</Badge>
            <div className="space-y-4">
              <h1 className="text-3xl font-semibold tracking-tight text-foreground sm:text-5xl">
                Kelola kebutuhan rumah tangga dengan lebih teratur.
              </h1>
              <p className="mx-auto max-w-2xl text-base leading-7 text-muted-foreground sm:text-lg">
                FMS v2 dirancang untuk membantu keluarga mengelola household,
                persediaan, dan arus kas dalam satu aplikasi yang mudah dipahami.
              </p>
            </div>
            <p className="text-sm text-muted-foreground">
              Fondasi aplikasi sedang dikembangkan secara bertahap.
            </p>
          </div>
        </CardContent>
      </Card>
      <footer className="py-6 text-center text-sm text-muted-foreground">
        FMS v2 · Family Management System
      </footer>
    </main>
  );
}
