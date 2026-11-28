'use client'

import React from 'react'

/**
 * Authentic Indonesian Payment Method Logos
 * Standardized vector SVGs for QRIS, E-Wallets (GoPay, OVO, DANA, ShopeePay),
 * and National Banks (BCA, Mandiri, BNI, BRI).
 */

// 1. QRIS (Quick Response Code Indonesian Standard)
export function QrisLogo({ height = 24, className = '', style = {}, ...props }) {
  return (
    <img
      src="/images/logo%20QRIS.png"
      alt="QRIS"
      className={className}
      style={{
        height: Math.max(24, Math.round(height * 1.45)),
        width: 'auto',
        objectFit: 'contain',
        display: 'inline-block',
        verticalAlign: 'middle',
        ...style,
      }}
      {...props}
    />
  )
}

// 2. GoPay
export function GopayLogo({ height = 24, className = '', style = {}, ...props }) {
  return (
    <img
      src="/images/LOGO%20GOPAY.webp"
      alt="GoPay"
      className={className}
      style={{
        height: Math.max(22, Math.round(height * 1.35)),
        width: 'auto',
        objectFit: 'contain',
        display: 'inline-block',
        verticalAlign: 'middle',
        ...style,
      }}
      {...props}
    />
  )
}

// 3. OVO
export function OvoLogo({ height = 24, className = '', ...props }) {
  return (
    <svg
      height={height}
      viewBox="0 0 84 30"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="OVO Logo"
      {...props}
    >
      <rect width="84" height="30" rx="6" fill="#4C2A86" />
      <text
        x="42"
        y="21.5"
        textAnchor="middle"
        fill="#ffffff"
        fontSize="17"
        fontWeight="900"
        fontFamily="system-ui, -apple-system, sans-serif"
        letterSpacing="2.5px"
      >
        OVO
      </text>
    </svg>
  )
}

// 4. DANA
export function DanaLogo({ height = 24, className = '', ...props }) {
  return (
    <svg
      height={height}
      viewBox="0 0 92 30"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="DANA Logo"
      {...props}
    >
      <rect width="92" height="30" rx="6" fill="#118EEA" />
      <text
        x="46"
        y="21"
        textAnchor="middle"
        fill="#ffffff"
        fontSize="16"
        fontWeight="800"
        fontFamily="system-ui, -apple-system, sans-serif"
        letterSpacing="1px"
      >
        DANA
      </text>
    </svg>
  )
}

// 5. ShopeePay
export function ShopeepayLogo({ height = 24, className = '', ...props }) {
  return (
    <svg
      height={height}
      viewBox="0 0 110 30"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="ShopeePay Logo"
      {...props}
    >
      <rect width="110" height="30" rx="6" fill="#EE4D2D" />
      {/* Bag Icon */}
      <path
        d="M14 11V10C14 7.79 15.79 6 18 6C20.21 6 22 7.79 22 10V11H24.5C25.05 11 25.5 11.45 25.5 12L24.5 23C24.5 23.55 24.05 24 23.5 24H12.5C11.95 24 11.5 23.55 11.5 23L10.5 12C10.5 11.45 10.95 11 11.5 11H14ZM16 11H20V10C20 8.9 19.1 8 18 8C16.9 8 16 8.9 16 10V11Z"
        fill="#ffffff"
      />
      <text
        x="31"
        y="20.5"
        fill="#ffffff"
        fontSize="12.5"
        fontWeight="800"
        fontFamily="system-ui, -apple-system, sans-serif"
      >
        ShopeePay
      </text>
    </svg>
  )
}

// 6. BCA (Bank Central Asia)
export function BcaLogo({ height = 24, className = '', ...props }) {
  return (
    <svg
      height={height}
      viewBox="0 0 88 30"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="BCA Logo"
      {...props}
    >
      <rect width="88" height="30" rx="6" fill="#005BAA" />
      <text
        x="44"
        y="21.5"
        textAnchor="middle"
        fill="#ffffff"
        fontSize="17"
        fontWeight="900"
        fontFamily="Arial, Helvetica, sans-serif"
        letterSpacing="1px"
      >
        BCA
      </text>
    </svg>
  )
}

// 7. Bank Mandiri
export function MandiriLogo({ height = 24, className = '', ...props }) {
  return (
    <svg
      height={height}
      viewBox="0 0 100 30"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="Mandiri Logo"
      {...props}
    >
      <rect width="100" height="30" rx="6" fill="#002D62" />
      {/* Mandiri Golden Ribbon */}
      <path
        d="M13 18C15 13 18 10 23 10C26 10 28 12 28 12C28 12 26 14 24 14C20 14 17 17 15 21L13 18Z"
        fill="#FFB700"
      />
      <text
        x="33"
        y="20.5"
        fill="#ffffff"
        fontSize="13.5"
        fontWeight="800"
        fontFamily="system-ui, -apple-system, sans-serif"
      >
        mandiri
      </text>
    </svg>
  )
}

// 8. BNI (Bank Negara Indonesia)
export function BniLogo({ height = 24, className = '', ...props }) {
  return (
    <svg
      height={height}
      viewBox="0 0 88 30"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="BNI Logo"
      {...props}
    >
      <rect width="88" height="30" rx="6" fill="#005E6A" />
      {/* Orange 46 Accent */}
      <rect x="7" y="6" width="18" height="18" rx="4" fill="#F15A24" />
      <text x="10" y="19.5" fill="#ffffff" fontSize="11" fontWeight="bold" fontFamily="sans-serif">
        46
      </text>
      <text
        x="34"
        y="21"
        fill="#ffffff"
        fontSize="16"
        fontWeight="900"
        fontFamily="system-ui, -apple-system, sans-serif"
        letterSpacing="1px"
      >
        BNI
      </text>
    </svg>
  )
}

// 9. BRI (Bank Rakyat Indonesia)
export function BriLogo({ height = 24, className = '', style = {}, ...props }) {
  return (
    <img
      src="/images/LOGO%20BRI.png"
      alt="Bank BRI"
      className={className}
      style={{
        height: Math.max(22, Math.round(height * 1.35)),
        width: 'auto',
        objectFit: 'contain',
        display: 'inline-block',
        verticalAlign: 'middle',
        ...style,
      }}
      {...props}
    />
  )
}

