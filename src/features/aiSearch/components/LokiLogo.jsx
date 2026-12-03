import React from 'react';
import logo from '../../../assets/loki.png';

export default function LokiLogo() {
  return <img src={logo} alt="" aria-hidden="true" width={28} height={28}
    className="w-7 h-7 object-contain shrink-0" draggable={false} />;
}
