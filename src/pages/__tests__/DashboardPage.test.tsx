import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { makeCtx } from "../../test/orgFixtures";
import DashboardPage from "../DashboardPage";
import SettingsPage from "../SettingsPage";

describe("DashboardPage", () => {
  it("조직·연도·기간·상태·내 역할을 보여준다", () => {
    render(<DashboardPage ctx={makeCtx()} />);
    expect(screen.getByText("컴퓨터학과")).toBeInTheDocument();
    expect(screen.getByText("2026년도 · 도약")).toBeInTheDocument();
    expect(screen.getByText("2026-03-01 ~ 2027-02-28")).toBeInTheDocument();
    expect(screen.getByText("진행 중")).toBeInTheDocument();
    expect(screen.getByText("확인")).toBeInTheDocument();
  });

  it("역할이 없으면 안내하고 읽기 전용 사유를 배지로 보여준다", () => {
    render(<DashboardPage ctx={makeCtx({ myRoles: [], readOnlyReason: "closed" })} />);
    expect(screen.getByText(/이 연도에 맡은 역할이 없습니다/)).toBeInTheDocument();
    expect(screen.getByText("마감됨")).toBeInTheDocument();
  });
});

describe("SettingsPage", () => {
  it("조직 정보와 역할 권한을 읽기 전용으로 보여준다", () => {
    render(<SettingsPage ctx={makeCtx()} />);
    expect(screen.getByText("cs")).toBeInTheDocument();
    expect(screen.getByText("3월")).toBeInTheDocument();
    expect(screen.getByText("승인")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
