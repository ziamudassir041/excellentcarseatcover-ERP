import type {
  AdvanceStatus,
  AttendanceStatus,
  EmployeeStatus,
  HolidayType,
  PayrollStatus,
} from "@/lib/stores/json-store";
import { Badge } from "@/components/ui/badge";

export function EmployeeStatusBadge({ status }: { status: EmployeeStatus }) {
  return (
    <Badge variant={status === "Active" ? "success" : "destructive"}>
      {status}
    </Badge>
  );
}

export function AttendanceStatusBadge({ status }: { status: AttendanceStatus }) {
  switch (status) {
    case "Present":
      return <Badge variant="success">Present</Badge>;
    case "Absent":
      return <Badge variant="destructive">Absent</Badge>;
    case "Half Day":
      return <Badge variant="warning">Half Day</Badge>;
    case "Paid Leave":
      return <Badge variant="default">Paid Leave</Badge>;
    case "Unpaid Leave":
      return <Badge variant="destructive">Unpaid Leave</Badge>;
    case "Sunday / Weekly Off":
      return <Badge variant="secondary">Sunday / Weekly Off</Badge>;
    case "Government Holiday":
      return <Badge variant="outline">Government Holiday</Badge>;
  }
}

export function HolidayTypeBadge({ type }: { type: HolidayType }) {
  switch (type) {
    case "Government Holiday":
      return <Badge variant="default">Government Holiday</Badge>;
    case "Festival Holiday":
      return <Badge variant="warning">Festival Holiday</Badge>;
    case "Company Holiday":
      return <Badge variant="secondary">Company Holiday</Badge>;
  }
}

export function AdvanceStatusBadge({ status }: { status: AdvanceStatus }) {
  switch (status) {
    case "Active":
      return <Badge variant="success">Active</Badge>;
    case "Corrected":
      return <Badge variant="warning">Corrected</Badge>;
    case "Reversed":
      return <Badge variant="destructive">Deleted</Badge>;
  }
}

export function PayrollStatusBadge({ status }: { status: PayrollStatus }) {
  switch (status) {
    case "Draft":
      return <Badge variant="outline">Draft</Badge>;
    case "Under Review":
      return <Badge variant="secondary">Under Review</Badge>;
    case "Finalized":
      return <Badge variant="default">Finalized</Badge>;
    case "Partially Paid":
      return <Badge variant="warning">Partially Paid</Badge>;
    case "Paid":
      return <Badge variant="success">Paid</Badge>;
  }
}

