import { connection } from "next/server"

import { handleVerifyMilestone } from "@/lib/verify-milestone-request"

export async function POST(request: Request) {
  await connection()
  return handleVerifyMilestone(request)
}
