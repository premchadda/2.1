import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import ProfileHeader from "../pages/dashboard/profile/ProfileHeader.jsx";
import { profileMediaFrom } from "../shared/utils/profileMedia.js";

it("keeps canonical photos first-party and honors an explicitly cleared value", () => {
  expect(
    profileMediaFrom({
      avatar: null,
      avatar_url: "https://example.test/old-avatar.webp",
      banner: "/assets/avatar/banner_999999_1.webp",
    }),
  ).toEqual({
    avatar: "",
    banner: "/assets/avatar/banner_999999_1.webp?profile-media=2",
  });
});

it("shows the cover fallback after a failed image and retries a newly saved cover", () => {
  const props = {
    user: { name: "Learner", banner: "/assets/avatar/banner_999999_1.webp" },
    personalInfo: {},
    userStats: {},
    bannerFileInputRef: { current: null },
  };
  const { rerender } = render(<ProfileHeader {...props} />);
  fireEvent.error(screen.getAllByAltText("Cover")[0]);
  expect(screen.queryByAltText("Cover")).toBeNull();
  rerender(
    <ProfileHeader
      {...props}
      user={{ ...props.user, banner: "/assets/avatar/banner_999999_2.webp" }}
    />,
  );
  expect(screen.getAllByAltText("Cover")).toHaveLength(2);
});

it("prioritizes the shared study summary while leaving private details to Personal", () => {
  const onViewAnalysis = vi.fn();
  const handlePhotoClick = vi.fn();
  const bannerFileInputRef = { current: { click: vi.fn() } };
  render(
    <ProfileHeader
      user={{ name: "Learner", email: "private@example.test", hasProPass: true, createdAt: "2026-01-01" }}
      personalInfo={{ phone: "1234567890", location: "Fixture City", category: "UR" }}
      userStats={{ testsAttempted: 21, avgAccuracy: 67, rank: 7, timeSpent: 12, streak: 3 }}
      fileInputRef={{ current: null }}
      bannerFileInputRef={bannerFileInputRef}
      onViewAnalysis={onViewAnalysis}
      handlePhotoClick={handlePhotoClick}
    />,
  );
  const progress = screen.getByRole("region", { name: "Your Progress" });
  for (const label of ["Tests", "Rank", "Hours", "Streak"]) {
    expect(within(progress).getByText(label)).toBeInTheDocument();
  }
  for (const value of ["21", "7", "12h", "3d"]) {
    expect(within(progress).getByText(value)).toBeInTheDocument();
  }
  expect(screen.getByRole("heading", { name: "Learner" })).toBeInTheDocument();
  expect(screen.queryByText("private@example.test")).not.toBeInTheDocument();
  expect(screen.queryByText("1234567890")).not.toBeInTheDocument();
  expect(screen.queryByText("Fixture City")).not.toBeInTheDocument();
  expect(screen.queryByText("Category: UR")).not.toBeInTheDocument();
  fireEvent.click(within(progress).getByRole("button", { name: "View Analysis" }));
  expect(onViewAnalysis).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Upload photo" }));
  expect(handlePhotoClick).toHaveBeenCalledTimes(1);
});
