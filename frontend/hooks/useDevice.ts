"use client";

import { useEffect, useState } from "react";
import {
  ClientDevice,
  getClientDevice,
  SSR_DEFAULT_DEVICE,
} from "@/lib/device";

export function useDevice(): ClientDevice {
  const [device, setDevice] = useState<ClientDevice>(SSR_DEFAULT_DEVICE);

  useEffect(() => {
    setDevice(getClientDevice());
  }, []);

  return device;
}
