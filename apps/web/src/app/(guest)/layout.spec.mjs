import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { verifyServerSession } from "../../lib/auth/verified-session.ts";
import { redirect } from "next/navigation";
import GuestLayout from "./layout.tsx";
import { GuestContent } from "./guest-content.tsx";
import { ProtectedContent } from "../(protected)/protected-content.tsx";

vi.mock("../../lib/auth/verified-session.ts", () => ({
  verifyServerSession: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((destination) => {
    throw new Error(`NEXT_REDIRECT:${destination}`);
  }),
}));

describe("GuestLayout", () => {
  const children = createElement("div", null, "guest content");

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(verifyServerSession).mockResolvedValue({ status: "ANONYMOUS" });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("renders guest children for anonymous users", async () => {
    await expect(GuestContent({ children })).resolves.toBe(children);
    expect(verifyServerSession).toHaveBeenCalledOnce();
    expect(redirect).not.toHaveBeenCalled();
  });

  it("redirects an authenticated user to /households", async () => {
    vi.mocked(verifyServerSession).mockResolvedValue({
      status: "AUTHENTICATED",
      user: { id: "backend-user-id", email: "user@example.test" },
    });

    await expect(GuestContent({ children })).rejects.toThrow(
      "NEXT_REDIRECT:/households",
    );
    expect(redirect).toHaveBeenCalledWith("/households");
  });

  it("hands an authenticated user to a protected route without a redirect loop", async () => {
    vi.mocked(verifyServerSession).mockResolvedValue({
      status: "AUTHENTICATED",
      user: { id: "backend-user-id", email: "user@example.test" },
    });

    await expect(GuestContent({ children })).rejects.toThrow(
      "NEXT_REDIRECT:/households",
    );
    await expect(ProtectedContent({ children })).resolves.toBe(children);
    expect(verifyServerSession).toHaveBeenCalledTimes(2);
  });

  it("shows service-unavailable feedback without redirecting", async () => {
    vi.mocked(verifyServerSession).mockResolvedValue({
      status: "UNAVAILABLE",
      reason: "BACKEND",
    });

    const result = await GuestContent({ children });

    expect(result.type).toBe("section");
    expect(result.props.role).toBe("alert");
    expect(result.props.children[0].props.children).toBe(
      "Layanan sementara tidak tersedia",
    );
    expect(redirect).not.toHaveBeenCalled();
  });

  it("keeps request-time verification behind a Suspense boundary", () => {
    const result = GuestLayout({ children });

    expect(result.type).toBe(Symbol.for("react.suspense"));
    expect(result.props.children.type).toBe(GuestContent);
    expect(result.props.children.props.children).toBe(children);
  });
});
