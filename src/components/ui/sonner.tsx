"use client";

import { Toaster as Sonner, type ToasterProps } from "sonner";

function Toaster(props: ToasterProps) {
  return (
    <Sonner
      theme="light"
      toastOptions={{
        style: {
          background: "#fffdf9",
          color: "#241710",
          border: "1px solid #e3d6c6",
        },
      }}
      {...props}
    />
  );
}

export { Toaster };
