import type { Metadata } from "next";
import "./globals.css";
import "./immersive.css";
import "./governance.css";
import "./workbench-type.css";
import "./basis-library.css";

export const metadata: Metadata = {
  title: "试金石｜面向OPC的智能体伦理与安全审计平台",
  description: "面向个人开发者、OPC与小团队，整理产品范围、风险问题、修改建议和检查依据。默认不要求上传完整代码。",
  icons: { icon: "/favicon.svg", shortcut: "/favicon.svg" },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="zh-CN"><body>{children}</body></html>;
}
