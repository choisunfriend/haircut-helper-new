// GET /api/customer/config — 앱이 어떤 로그인 버튼을 보여 줄지 (켜진 로그인 방식)
//   → { success, providers: { apple: bool, appleWeb: bool, google: bool, kakao: bool } }
//   appleWeb (2026-11-30): 브라우저·안드로이드에서 애플 로그인(APPLE_SERVICES_ID 넣었을 때)
import { cjson, preflight } from "@/lib/customer-auth"
import { providerEnabled } from "@/lib/oidc"
import { webEnabled } from "@/lib/oauth-web"

export function GET(request: Request) {
  return cjson(request, {
    success: true,
    providers: {
      apple: providerEnabled("apple"),
      appleWeb: providerEnabled("apple") && webEnabled("apple"),
      google: providerEnabled("google") && webEnabled("google"),
      kakao: providerEnabled("kakao") && webEnabled("kakao"),
    },
  })
}
export const OPTIONS = (request: Request) => preflight(request)
