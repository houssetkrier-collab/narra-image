// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const routerMock = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => routerMock,
}));

import { AuthForm } from "@/components/marketing/auth-form";
import { ForgotPasswordForm } from "@/components/marketing/forgot-password-form";
import { ProfileForm } from "@/components/settings/profile-form";

describe("密码管理界面交互", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("登录表单显示忘记密码入口与重置成功提示，注册表单不显示", () => {
    const { rerender } = render(
      <AuthForm mode="login" resetNotice="密码已重置，请使用新密码登录" />,
    );
    const link = screen.getByRole("link", { name: "忘记密码？" });
    expect(link).toHaveAttribute("href", "/forgot-password");
    expect(screen.getByRole("status")).toHaveTextContent("密码已重置");

    rerender(<AuthForm mode="register" />);
    expect(screen.queryByRole("link", { name: "忘记密码？" })).not.toBeInTheDocument();
  });

  it("忘记密码页在未启用发信时给出提示，启用时完成发码并提交重置", async () => {
    const { rerender } = render(<ForgotPasswordForm emailDeliveryEnabled={false} />);
    expect(screen.getByRole("status")).toHaveTextContent("未配置邮箱发信服务");

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ data: { message: "验证码已发送" } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ data: { message: "密码已重置" } }),
      });
    vi.stubGlobal("fetch", fetchMock);

    rerender(<ForgotPasswordForm emailDeliveryEnabled={true} turnstile={null} />);

    fireEvent.change(screen.getByLabelText("注册邮箱"), {
      target: { value: "646636826@qq.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "发送验证码" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/auth/forgot-password",
        expect.objectContaining({ method: "POST" }),
      );
    });

    fireEvent.change(screen.getByLabelText("邮箱验证码"), {
      target: { value: "123456" },
    });
    fireEvent.change(screen.getByLabelText("新密码"), {
      target: { value: "NewPass12345" },
    });
    fireEvent.change(screen.getByLabelText("确认新密码"), {
      target: { value: "Mismatch12345" },
    });
    fireEvent.click(screen.getByRole("button", { name: "确认重置密码" }));
    expect(screen.getByRole("alert")).toHaveTextContent("两次输入的新密码不一致");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByLabelText("确认新密码"), {
      target: { value: "NewPass12345" },
    });
    fireEvent.click(screen.getByRole("button", { name: "确认重置密码" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/auth/reset-password",
        expect.objectContaining({ method: "POST" }),
      );
      expect(routerMock.push).toHaveBeenCalledWith("/login?reset=1");
    });
  });

  it("个人设置页按 hasPassword 切换修改密码与首次设置密码模式", () => {
    const baseUser = {
      id: "u1",
      email: "646636826@qq.com",
      nickname: "charlotte",
      avatarUrl: null,
      credits: 0,
      role: "user" as const,
      userNo: 59,
    };

    const { rerender } = render(
      <ProfileForm
        user={baseUser}
        oauthProvider="linuxdo"
        hasPassword={false}
        linuxdoEnabled={true}
        queryNotice={null}
      />,
    );
    expect(screen.getByRole("heading", { name: "设置登录密码" })).toBeInTheDocument();
    expect(screen.queryByLabelText("当前密码")).not.toBeInTheDocument();

    rerender(
      <ProfileForm
        user={baseUser}
        oauthProvider="linuxdo"
        hasPassword={true}
        linuxdoEnabled={true}
        queryNotice={null}
      />,
    );
    // Notice localHasPassword initializes once per mount; unmount/remount to test true initial prop
    cleanup();
    render(
      <ProfileForm
        user={baseUser}
        oauthProvider="linuxdo"
        hasPassword={true}
        linuxdoEnabled={true}
        queryNotice={null}
      />,
    );
    expect(screen.getByRole("heading", { name: "修改密码" })).toBeInTheDocument();
    expect(screen.getByLabelText("当前密码")).toBeInTheDocument();
  });
});
