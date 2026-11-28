ALTER TABLE "User" ADD COLUMN "userNo" SERIAL;
CREATE UNIQUE INDEX "User_userNo_key" ON "User"("userNo");
