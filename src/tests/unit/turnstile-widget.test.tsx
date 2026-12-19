import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TurnstileWidget } from "@/components/auth/turnstile-widget";

describe("Turnstile 验证组件", () => {
  afterEach(() => { delete window.turnstile; });

  it("脚本加载失败后可以直接重试，迟到的组件回调失效", async () => {
    const onError = vi.fn();
    const verify = vi.fn();
    const { rerender, unmount } = render(<TurnstileWidget siteKey="first" onVerify={verify} />);
    const selector = 'script[src*="challenges.cloudflare.com/turnstile"]';
    const first = document.querySelector(selector)!;
    rerender(<TurnstileWidget siteKey="first" onVerify={verify} onError={onError} />);
    fireEvent.error(first);
    fireEvent.click(await screen.findByRole("button", { name: "重新加载验证" }));
    expect(onError).toHaveBeenCalledTimes(1);
    const second = document.querySelector(selector)!;
    expect(second).not.toBe(first);
    const renderWidget = vi.fn(() => "widget");
    window.turnstile = { render: renderWidget, remove: vi.fn(), reset: vi.fn() };
    fireEvent.load(second);
    await waitFor(() => expect(renderWidget).toHaveBeenCalledTimes(1));
    const oldCallback = vi.mocked(window.turnstile.render).mock.calls[0][1].callback;
    rerender(<TurnstileWidget siteKey="second" onVerify={verify} />);
    await waitFor(() => expect(renderWidget).toHaveBeenCalledTimes(2));
    act(() => oldCallback?.("expired"));
    expect(verify).not.toHaveBeenCalled();
    unmount();
    second.remove();
  });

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
