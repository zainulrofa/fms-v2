import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { verifyServerSession } from "../../lib/auth/verified-session.ts";
import { redirect } from "next/navigation";
import ProtectedLayout from "./layout.tsx";
import { ProtectedContent } from "./protected-content.tsx";

vi.mock("../../lib/auth/verified-session.ts", () => ({
  verifyServerSession: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((destination) => {
    throw new Error(`NEXT_REDIRECT:${destination}`);
  }),
}));

describe("ProtectedLayout", () => {
  const children = createElement("div", null, "private content");

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(verifyServerSession).mockResolvedValue({
      status: "AUTHENTICATED",
      user: { id: "backend-user-id", email: "user@example.test" },
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("renders private children only for a backend-verified session", async () => {
    await expect(ProtectedContent({ children })).resolves.toBe(children);
    expect(verifyServerSession).toHaveBeenCalledOnce();
    expect(redirect).not.toHaveBeenCalled();
  });

  it("redirects anonymous users to login", async () => {
    vi.mocked(verifyServerSession).mockResolvedValue({ status: "ANONYMOUS" });

    await expect(ProtectedContent({ children })).rejects.toThrow(
      "NEXT_REDIRECT:/login",
    );
    expect(redirect).toHaveBeenCalledWith("/login");
  });

  it("shows an unavailable state instead of treating backend errors as logout", async () => {
    vi.mocked(verifyServerSession).mockResolvedValue({
      status: "UNAVAILABLE",
      reason: "BACKEND",
    });

    const result = await ProtectedContent({ children });

    expect(result.type).toBe("section");
    expect(result.props.role).toBe("alert");
    expect(result.props.children[0].props.children).toBe(
      "Layanan sementara tidak tersedia",
    );
    expect(redirect).not.toHaveBeenCalled();
  });

  it("keeps request-time verification behind a Suspense boundary", () => {
    const result = ProtectedLayout({ children });

    expect(result.type).toBe(Symbol.for("react.suspense"));
    expect(result.props.children.type).toBe(ProtectedContent);
    expect(result.props.children.props.children).toBe(children);
  });
});
