import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";

const buttonVariants = ["primary", "secondary", "outline", "ghost", "destructive"] as const;
const buttonSizes = ["sm", "md", "lg"] as const;
const badgeVariants = ["default", "secondary", "success", "warning", "destructive", "outline"] as const;
const alertVariants = ["default", "success", "warning", "destructive"] as const;

export default function ComponentsShowcasePage() {
  if (process.env.NODE_ENV !== "development") {
    notFound();
  }

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-10 px-4 py-8 sm:px-6 sm:py-12 lg:px-8">
      <header className="space-y-3">
        <p className="text-sm font-semibold uppercase tracking-wider text-primary">FMS v2 · Development</p>
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Component Showcase</h1>
        <p className="max-w-2xl text-muted-foreground">
          Design System dan shared UI primitives. Route ini hanya tersedia saat development.
        </p>
      </header>

      <section aria-labelledby="buttons-heading" className="space-y-4">
        <SectionHeading id="buttons-heading" title="Button" description="Variants, sizes, disabled, dan loading." />
        <Card>
          <CardContent className="space-y-6 pt-6">
            <div className="space-y-3">
              <h3 className="text-sm font-medium">Variants · size md</h3>
              <div className="flex flex-wrap items-center gap-3">
                {buttonVariants.map((variant) => (
                  <div className="flex flex-col items-start gap-2" key={variant}>
                    <Button variant={variant}>{variant}</Button>
                    <span className="text-xs text-muted-foreground">{variant}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="space-y-3">
              <h3 className="text-sm font-medium">Sizes · primary</h3>
              <div className="flex flex-wrap items-end gap-3">
                {buttonSizes.map((size) => (
                  <div className="flex flex-col items-start gap-2" key={size}>
                    <Button size={size}>Button {size}</Button>
                    <span className="text-xs text-muted-foreground">{size}</span>
                  </div>
                ))}
                <div className="flex flex-col items-start gap-2">
                  <Button disabled>Disabled</Button>
                  <span className="text-xs text-muted-foreground">disabled</span>
                </div>
                <div className="flex flex-col items-start gap-2">
                  <Button disabled>
                    <Spinner size="sm" label="Loading" />
                    Saving
                  </Button>
                  <span className="text-xs text-muted-foreground">loading</span>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      </section>

      <section aria-labelledby="inputs-heading" className="space-y-4">
        <SectionHeading id="inputs-heading" title="Input & Label" description="Native input states dan relasi label/helper." />
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader><CardTitle>Input states</CardTitle><CardDescription>Fokuskan input pertama untuk melihat focus ring.</CardDescription></CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2"><Label htmlFor="showcase-default">Default / focus</Label><Input id="showcase-default" placeholder="Ketik di sini untuk mencoba" /></div>
              <div className="space-y-2"><Label htmlFor="showcase-disabled">Disabled</Label><Input id="showcase-disabled" disabled value="Tidak dapat diedit" readOnly /></div>
              <div className="space-y-2"><Label htmlFor="showcase-invalid">Invalid / error</Label><Input id="showcase-invalid" aria-invalid="true" aria-describedby="showcase-error" defaultValue="alamat-email-tidak-valid" /><p className="text-sm text-destructive" id="showcase-error">Masukkan alamat email yang valid.</p></div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Label dan helper</CardTitle><CardDescription>Label terhubung melalui htmlFor dan id.</CardDescription></CardHeader>
            <CardContent className="space-y-2">
              <Label htmlFor="showcase-name">Nama household</Label>
              <Input id="showcase-name" aria-describedby="showcase-name-help" placeholder="Contoh: Keluarga Harmoni" />
              <p className="text-sm text-muted-foreground" id="showcase-name-help">Nama ini dapat diubah nanti.</p>
            </CardContent>
          </Card>
        </div>
      </section>

      <section aria-labelledby="cards-heading" className="space-y-4">
        <SectionHeading id="cards-heading" title="Card" description="Komposisi card dan contoh ringkas lainnya." />
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader><CardTitle>Ringkasan household</CardTitle><CardDescription>Komposisi lengkap header, content, dan footer.</CardDescription></CardHeader>
            <CardContent><p className="text-sm">Anggota aktif <strong className="text-foreground">4 orang</strong></p></CardContent>
            <CardFooter className="justify-between border-t border-border pt-4"><span className="text-sm text-muted-foreground">Diperbarui hari ini</span><Button variant="outline" size="sm">Lihat detail</Button></CardFooter>
          </Card>
          <Card className="flex items-center justify-between gap-4 p-5">
            <div><p className="text-sm text-muted-foreground">Total item</p><p className="mt-1 text-2xl font-semibold">128</p></div>
            <Badge variant="success">Stok tercatat</Badge>
          </Card>
        </div>
      </section>

      <section aria-labelledby="badges-heading" className="space-y-4">
        <SectionHeading id="badges-heading" title="Badge" description="Status selalu disertai label teks." />
        <Card><CardContent className="flex flex-wrap gap-3 pt-6">
          {badgeVariants.map((variant) => <Badge key={variant} variant={variant}>{variant}</Badge>)}
        </CardContent></Card>
      </section>

      <section aria-labelledby="alerts-heading" className="space-y-4">
        <SectionHeading id="alerts-heading" title="Alert" description="Hanya destructive memakai role=alert secara default." />
        <div className="space-y-3">
          {alertVariants.map((variant) => <Alert key={variant} variant={variant}><strong className="font-semibold">{variant}</strong><span className="ml-2">Contoh pesan untuk variant {variant}.</span></Alert>)}
        </div>
      </section>

      <section aria-labelledby="spinner-heading" className="space-y-4">
        <SectionHeading id="spinner-heading" title="Spinner" description="Indikator loading dengan label aksesibel." />
        <Card><CardContent className="flex flex-wrap items-end gap-8 pt-6">
          {(["sm", "md", "lg"] as const).map((size) => <div className="flex items-center gap-3" key={size}><Spinner size={size} label={`Memuat ukuran ${size}`} /><span className="text-sm text-muted-foreground">{size} · Memuat data</span></div>)}
        </CardContent></Card>
      </section>
    </main>
  );
}

function SectionHeading({ id, title, description }: { id: string; title: string; description: string }) {
  return (
    <div>
      <h2 className="text-xl font-semibold tracking-tight" id={id}>{title}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{description}</p>
    </div>
  );
}
