import logo from '@/pono/favicon.png'

export function Wing({ className }: { className?: string }) {
  return <img alt="PonoTrading" className={className} width={40} height={40} src={logo} />
}
