import * as React from "react"

export interface RouteState {
  pathname: string
  search: string
  hash: string
  searchParams: URLSearchParams
}

function normalizePath(path: string): string {
  if (!path) return "/"
  const clean = path.split("?")[0].split("#")[0] || "/"
  if (clean.length > 1 && clean.endsWith("/")) {
    return clean.slice(0, -1)
  }
  return clean.startsWith("/") ? clean : `/${clean}`
}

function readWindowRoute(): RouteState {
  if (typeof window === "undefined") {
    return {
      pathname: "/",
      search: "",
      hash: "",
      searchParams: new URLSearchParams(),
    }
  }
  const pathname = normalizePath(window.location.pathname)
  const search = window.location.search || ""
  const hash = window.location.hash || ""
  return {
    pathname,
    search,
    hash,
    searchParams: new URLSearchParams(search),
  }
}

export function navigateTo(to: string, options?: { replace?: boolean }) {
  if (typeof window === "undefined") return
  const url = new URL(to, window.location.origin)
  const next = `${normalizePath(url.pathname)}${url.search}${url.hash}`
  const current = `${normalizePath(window.location.pathname)}${window.location.search}${window.location.hash}`

  if (next !== current) {
    if (options?.replace) {
      window.history.replaceState(null, "", next)
    } else {
      window.history.pushState(null, "", next)
    }
  }

  window.dispatchEvent(new PopStateEvent("popstate"))

  if (url.hash) {
    const id = url.hash.slice(1)
    window.requestAnimationFrame(() => {
      const target = document.getElementById(id)
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "start" })
      }
    })
  } else {
    window.scrollTo({ top: 0, behavior: "auto" })
  }
}

export function useRouter() {
  const [route, setRoute] = React.useState<RouteState>(() => readWindowRoute())

  React.useEffect(() => {
    const handlePop = () => {
      setRoute(readWindowRoute())
    }
    window.addEventListener("popstate", handlePop)
    return () => window.removeEventListener("popstate", handlePop)
  }, [])

  const navigate = React.useCallback((to: string, options?: { replace?: boolean }) => {
    navigateTo(to, options)
  }, [])

  return {
    ...route,
    navigate,
  }
}

export interface RouteLinkProps
  extends Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href"> {
  to: string
  replace?: boolean
}

export function RouteLink({ to, replace, onClick, ...rest }: RouteLinkProps) {
  const handleClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (onClick) onClick(e)
    if (
      e.defaultPrevented ||
      e.button !== 0 ||
      e.metaKey ||
      e.ctrlKey ||
      e.shiftKey ||
      e.altKey ||
      rest.target === "_blank"
    ) {
      return
    }
    if (to.startsWith("http://") || to.startsWith("https://") || to.startsWith("mailto:")) {
      return
    }
    e.preventDefault()
    navigateTo(to, { replace })
  }

  return <a href={to} onClick={handleClick} {...rest} />
}
