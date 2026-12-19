// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { H3GuideDrawer } from "@/components/video/parts/h3-guide-drawer";
import { H3_DEFAULT_PRESETS, type VideoQuotaSummary } from "@/lib/h3-video/catalog";

const QUOTA: VideoQuotaSummary = {
  dateKey: "2026-12-19",
  dailyLimit: 3,
  dailyUsed: 1,
  dailyRemaining: 2,
  siteDailyLimit: 60,
  siteDailyUsed: 6,
  siteDailyRemaining: 54,
  permanentRemaining: 0,
  totalRemaining: 2,
  activeCount: 1,
  maxActive: 2,
};

afterEach(() => {
  cleanup();
  document.body.style.overflow = "";
});

describe("H3GuideDrawer", () => {
  it("shows live quota limits, 30s split reminder, and closes on Escape", () => {
    const onClose = vi.fn();
    render(
      <H3GuideDrawer
        open={true}
        onClose={onClose}
        quota={QUOTA}
        selectedPreset={H3_DEFAULT_PRESETS[3]}
        currentPrompt=""
        onApplyTemplate={vi.fn()}
      />,
    );

    expect(screen.getByText(/请走模板，别直接用大白话自然语言硬写/)).toBeInTheDocument();
    expect(screen.getByText("60")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByText(/---------（9 个横杠）/)).toBeInTheDocument();
    expect(screen.getAllByText(/9:16 竖屏/).length).toBe(2);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("applies template directly when prompt is empty and confirms before overwriting non-empty prompt", () => {
    const onApply = vi.fn();
    const onClose = vi.fn();

    const { rerender } = render(
      <H3GuideDrawer
        open={true}
        onClose={onClose}
        quota={QUOTA}
        selectedPreset={H3_DEFAULT_PRESETS[0]}
        currentPrompt=""
        onApplyTemplate={onApply}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "语法模板" }));
    fireEvent.click(screen.getAllByRole("button", { name: "填入主框" })[0]);

    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply.mock.calls[0][0]).toContain("subject_definitions:");
    expect(onClose).toHaveBeenCalledTimes(1);

    onApply.mockClear();
    onClose.mockClear();

    rerender(
      <H3GuideDrawer
        open={true}
        onClose={onClose}
        quota={QUOTA}
        selectedPreset={H3_DEFAULT_PRESETS[0]}
        currentPrompt="现有草稿"
        onApplyTemplate={onApply}
      />,
    );

    fireEvent.click(screen.getAllByRole("button", { name: "填入主框" })[0]);
    expect(onApply).not.toHaveBeenCalled();
    expect(screen.getByText(/主提示词框已有内容，确认用此模板替换/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "确认替换" }));
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("tracks checklist toggles and displays progress count", () => {
    render(
      <H3GuideDrawer
        open={true}
        onClose={vi.fn()}
        quota={QUOTA}
        selectedPreset={H3_DEFAULT_PRESETS[0]}
        currentPrompt=""
        onApplyTemplate={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "避坑自检" }));
    expect(screen.getByText("0/6")).toBeInTheDocument();

    const checkboxes = screen.getAllByRole("checkbox");
    fireEvent.click(checkboxes[0]);
    fireEvent.click(checkboxes[1]);
    expect(screen.getByText("2/6")).toBeInTheDocument();
  });
});
