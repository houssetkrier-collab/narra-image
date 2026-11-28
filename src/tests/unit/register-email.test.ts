import { registerSchema } from "@/lib/validators";

describe("注册邮箱", () => {
  it("仅接受数字 QQ 邮箱", () => {
    const data = { inviteCode: "test", password: "password123" };
    expect(registerSchema.safeParse({ ...data, email: "42@qq.com" }).success).toBe(true);
    for (const email of ["name@qq.com", "42@example.com", "4.2@qq.com"]) {
      expect(registerSchema.safeParse({ ...data, email }).success).toBe(false);
    }
  });
});
