import { act, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TurnstileWidget } from "@/components/auth/turnstile-widget";

describe("Turnstile 验证组件", () => {
  afterEach(() => { delete window.turnstile; });

  it("父组件更新回调时保留已完成的验证", async () => {
    let complete: ((token: string) => void) | undefined;
    const remove = vi.fn();
    const renderWidget = vi.fn((_el, options) => {
      complete = options.callback;
      return "widget-1";
    });
    window.turnstile = { render: renderWidget, remove, reset: vi.fn() };
    const first = vi.fn();
    const { rerender } = render(<TurnstileWidget siteKey="site" onVerify={first} />);
    await waitFor(() => expect(renderWidget).toHaveBeenCalledTimes(1));
    act(() => complete?.("token"));
    expect(first).toHaveBeenCalledWith("token");
    const next = vi.fn();
    rerender(<TurnstileWidget siteKey="site" onVerify={next} onExpire={() => {}} />);
    expect(remove).not.toHaveBeenCalled();
    expect(renderWidget).toHaveBeenCalledTimes(1);
    act(() => complete?.("new-token"));
    expect(next).toHaveBeenCalledWith("new-token");
  });
});
